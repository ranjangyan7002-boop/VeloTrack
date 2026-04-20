import { useState, useRef, useEffect, useCallback } from 'react';
import { db, type Trip, type LocationPoint } from '../db/schema';
import { v4 as uuidv4 } from 'uuid';

export interface TrackingMetrics {
  currentSpeed: number;
  totalDistance: number;
  maxSpeed: number;
  avgSpeed: number;
  minSpeed: number;
  elapsedTime: number;
  currentCadence: number;
  currentPower: number;
  currentHeartRate: number;
}

export function useTracking() {
  const [activeTrip, setActiveTrip] = useState<Trip | null>(null);
  const [points, setPoints] = useState<LocationPoint[]>([]);
  const [metrics, setMetrics] = useState<TrackingMetrics>({
    currentSpeed: 0,
    totalDistance: 0,
    maxSpeed: 0,
    avgSpeed: 0,
    minSpeed: Infinity,
    elapsedTime: 0,
    currentCadence: 0,
    currentPower: 0,
    currentHeartRate: 0,
  });
  
  const watchIdRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const startTimestampRef = useRef<number | null>(null);

  // Simulation state refs
  const simCadenceRef = useRef(85);
  const simPowerRef = useRef(180);
  const simHeartRateRef = useRef(130);

  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371000; // Earth radius in meters
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
      Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
      Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  };

  const startTrip = async () => {
    const id = uuidv4();
    const newTrip: Trip = {
      id,
      startTime: Date.now(),
      totalDistance: 0,
      maxSpeed: 0,
      avgSpeed: 0,
      status: 'active',
      synced: false,
    };
    
    await db.trips.add(newTrip);
    setActiveTrip(newTrip);
    setPoints([]);
    setMetrics({
      currentSpeed: 0,
      totalDistance: 0,
      maxSpeed: 0,
      avgSpeed: 0,
      minSpeed: Infinity,
      elapsedTime: 0,
      currentCadence: 0,
      currentPower: 0,
      currentHeartRate: 0,
    });
    
    startTimestampRef.current = Date.now();
    startTracking(id);
    startTimer();
  };

  const startTracking = (tripId: string) => {
    if (watchIdRef.current) navigator.geolocation.clearWatch(watchIdRef.current);
    
    watchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const { latitude, longitude, speed } = pos.coords;
        const s = speed || 0; // m/s
        
        // Simulate data if moving
        let c = 0;
        let p = 0;
        let hr = 0;

        if (s > 0.5) {
          // Random walk for cadence
          simCadenceRef.current = Math.min(110, Math.max(60, simCadenceRef.current + (Math.random() - 0.5) * 4));
          c = Math.round(simCadenceRef.current);
          
          // Power proportional to speed^3 (simplified drag model) + noise
          const basePower = 15 * Math.pow(s * 3.6, 1.2); 
          simPowerRef.current = Math.min(600, Math.max(50, basePower + (Math.random() - 0.5) * 50));
          p = Math.round(simPowerRef.current);

          // HR proportional to power
          const targetHr = 80 + (simPowerRef.current / 4);
          simHeartRateRef.current = simHeartRateRef.current * 0.95 + targetHr * 0.05; // Smoothing
          hr = Math.round(simHeartRateRef.current);
        } else {
          hr = 70; // Resting HR when stopped
        }

        const newPoint: LocationPoint = {
          tripId,
          latitude,
          longitude,
          speed: s,
          timestamp: Date.now(),
          cadence: c,
          power: p,
          heartRate: hr
        };

        setPoints(prev => {
          const updated = [...prev, newPoint];
          
          // Calculate Metrics
          let dist = metrics.totalDistance;
          if (prev.length > 0) {
            const last = prev[prev.length - 1];
            dist += calculateDistance(last.latitude, last.longitude, latitude, longitude);
          }

          const max = Math.max(metrics.maxSpeed, s);
          const min = s > 0 ? Math.min(metrics.minSpeed, s) : metrics.minSpeed;
          const avg = updated.reduce((acc, p) => acc + p.speed, 0) / updated.length;

          setMetrics(m => ({
            ...m,
            currentSpeed: s,
            totalDistance: dist,
            maxSpeed: max,
            minSpeed: min,
            avgSpeed: avg,
            currentCadence: c,
            currentPower: p,
            currentHeartRate: hr
          }));

          return updated;
        });

        await db.locationPoints.add(newPoint);
      },
      (err) => console.error(err),
      { enableHighAccuracy: true }
    );
  };

  const startTimer = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      if (startTimestampRef.current) {
        setMetrics(m => ({
          ...m,
          elapsedTime: Math.floor((Date.now() - startTimestampRef.current!) / 1000)
        }));
      }
    }, 1000);
  };

  const pauseTrip = async () => {
    if (!activeTrip) return;
    const updatedStatus = activeTrip.status === 'active' ? 'paused' : 'active';
    
    if (updatedStatus === 'paused') {
      if (watchIdRef.current) navigator.geolocation.clearWatch(watchIdRef.current);
      if (timerRef.current) clearInterval(timerRef.current);
    } else {
      startTracking(activeTrip.id);
      startTimer();
    }

    await db.trips.update(activeTrip.id, { status: updatedStatus });
    setActiveTrip(prev => prev ? { ...prev, status: updatedStatus } : null);
  };

  const endTrip = async () => {
    if (!activeTrip) return;
    
    if (watchIdRef.current) navigator.geolocation.clearWatch(watchIdRef.current);
    if (timerRef.current) clearInterval(timerRef.current);

    const activePoints = points.filter(p => p.speed > 0.5);
    
    const avgCadence = activePoints.length > 0 
      ? Math.round(activePoints.reduce((acc, p) => acc + (p.cadence || 0), 0) / activePoints.length)
      : 0;
    
    const avgPower = activePoints.length > 0
      ? Math.round(activePoints.reduce((acc, p) => acc + (p.power || 0), 0) / activePoints.length)
      : 0;
      
    const avgHR = points.length > 0
      ? Math.round(points.reduce((acc, p) => acc + (p.heartRate || 0), 0) / points.length)
      : 0;

    const finalTrip: Trip = {
      ...activeTrip,
      endTime: Date.now(),
      totalDistance: metrics.totalDistance,
      maxSpeed: metrics.maxSpeed,
      avgSpeed: metrics.avgSpeed,
      minSpeed: metrics.minSpeed === Infinity ? 0 : metrics.minSpeed,
      avgCadence,
      avgPower,
      avgHeartRate: avgHR,
      status: 'completed'
    };

    await db.trips.update(activeTrip.id, finalTrip);
    setActiveTrip(null);
    return finalTrip;
  };

  return {
    activeTrip,
    points,
    metrics,
    startTrip,
    pauseTrip,
    endTrip
  };
}
