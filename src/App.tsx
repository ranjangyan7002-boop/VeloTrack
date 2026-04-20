import React, { useState, useEffect, useCallback } from 'react';
import { useTracking } from './hooks/useTracking';
import { db, type Trip, type LocationPoint } from './db/schema';
import { syncService, type SyncResult } from './services/syncService';
import { useLiveQuery } from 'dexie-react-hooks';
import { MapContainer, TileLayer, Polyline, useMap, Marker } from 'react-leaflet';
import L from 'leaflet';
import { 
  ResponsiveContainer, 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip as ChartTooltip, 
} from 'recharts';
import { 
  Zap, 
  Map as MapIcon, 
  History, 
  Settings, 
  User, 
  Pause, 
  Play, 
  Square,
  ChevronRight,
  Database,
  RefreshCw,
  TrendingUp,
  MapPin,
  AlertCircle,
  CheckCircle2,
  Bell
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface Toast {
  id: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  icon?: React.ReactNode;
}

// Fix for Leaflet marker icons in Vite
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

const DefaultIcon = L.icon({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});
L.Marker.prototype.options.icon = DefaultIcon;

// Helper to format time
const formatTime = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map(v => v.toString().padStart(2, '0')).join(':');
};

const formatDistance = (meters: number) => (meters / 1000).toFixed(2);
const formatSpeed = (ms: number) => (ms * 3.6).toFixed(1);

// Component to recenter map
function ChangeView({ center }: { center: [number, number] }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center);
  }, [center, map]);
  return null;
}

export default function App() {
  const [view, setView] = useState<'active' | 'history' | 'details'>('active');
  const [selectedTrip, setSelectedTrip] = useState<Trip | null>(null);
  const [selectedTripPoints, setSelectedTripPoints] = useState<LocationPoint[]>([]);
  const [syncStatus, setSyncStatus] = useState<{ status: 'idle' | 'syncing' | 'success' | 'error', message?: string }>({ status: 'idle' });
  const [toasts, setToasts] = useState<Toast[]>([]);

  const addToast = useCallback((message: string, type: Toast['type'] = 'info', icon?: React.ReactNode) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts(prev => [...prev, { id, message, type, icon }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  }, []);
  
  const { 
    activeTrip, 
    points, 
    metrics, 
    startTrip, 
    pauseTrip, 
    endTrip 
  } = useTracking();

  const history = useLiveQuery(() => db.trips.orderBy('startTime').reverse().toArray());

  useEffect(() => {
    // Fetch points when a trip is selected for details
    if (view === 'details' && selectedTrip) {
      db.locationPoints.where('tripId').equals(selectedTrip.id).toArray()
        .then(pts => setSelectedTripPoints(pts));
    } else {
      setSelectedTripPoints([]);
    }
  }, [view, selectedTrip]);

  const currentCoords: [number, number] = points.length > 0 
    ? [points[points.length - 1].latitude, points[points.length - 1].longitude]
    : [40.7128, -74.0060]; // Default New York

  const isSyncingRef = React.useRef(false);

  // Sync logic - Optimized to prevent infinite loops and UI flickering
  const performSync = useCallback(async (isManual = false) => {
    if (isSyncingRef.current) return;
    
    try {
      // Check if there are actually trips to sync before bothering the UI state
      const unsyncedCount = await db.trips
        .where('status')
        .equals('completed')
        .and(trip => !trip.synced)
        .count();

      // If nothing to sync and not a manual request, exit quietly
      if (unsyncedCount === 0 && !isManual) return;

      isSyncingRef.current = true;
      setSyncStatus({ status: 'syncing' });
      
      const result = await syncService.syncCompletedTrips();
      
      if (result.error) {
        setSyncStatus({ status: 'error', message: result.error });
        // Only toast errors if manually requested to avoid background spam
        if (isManual) {
          addToast(result.error, 'error', <AlertCircle className="w-4 h-4" />);
        }
      } else if (result.tripsSynced > 0) {
        setSyncStatus({ status: 'success', message: `Synced ${result.tripsSynced} trips` });
        addToast(`Cloud Sync: ${result.tripsSynced} rides uploaded`, 'success', <CheckCircle2 className="w-4 h-4" />);
        setTimeout(() => setSyncStatus({ status: 'idle' }), 3000);
      } else {
        setSyncStatus({ status: 'idle' });
      }
    } catch (err) {
      console.error('Critical sync failure:', err);
      setSyncStatus({ status: 'error', message: 'Sync failed internally' });
    } finally {
      isSyncingRef.current = false;
    }
  }, [addToast]);

  const handleStartTrip = async () => {
    await startTrip();
    addToast('Tracking Session Started', 'success', <Play className="w-4 h-4 fill-emerald-500 text-emerald-500" />);
  };

  const handlePauseTrip = async () => {
    await pauseTrip();
    const isPaused = activeTrip?.status === 'active'; 
    if (isPaused) {
      addToast('Session Paused', 'warning', <Pause className="w-4 h-4 fill-amber-500 text-amber-500" />);
    } else {
      addToast('Session Resumed', 'success', <Play className="w-4 h-4 fill-emerald-500 text-emerald-500" />);
    }
  };

  const handleEndTrip = async () => {
    const trip = await endTrip();
    if (trip) {
      addToast('Ride Completed & Saved', 'success', <CheckCircle2 className="w-4 h-4 text-sky-500" />);
      setSelectedTrip(trip);
      setView('details');
    }
  };

  useEffect(() => {
    // Initial silent sync
    performSync(false);
    
    // Low frequency background sync (5 mins)
    const interval = setInterval(() => performSync(false), 300000);
    return () => clearInterval(interval);
  }, [performSync]);

  return (
    <div className="w-full h-screen bg-slate-950 text-slate-50 flex flex-col overflow-hidden font-sans">
      {/* Top Header / Status Bar */}
      <header className="h-16 flex items-center justify-between px-4 md:px-8 bg-slate-900 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2 md:gap-3">
          <div className="w-8 h-8 md:w-10 md:h-10 bg-sky-500 rounded-lg md:rounded-xl flex items-center justify-center shadow-[0_0_15px_rgba(14,165,233,0.3)]">
            <MapIcon className="w-5 h-5 md:w-6 md:h-6 text-white" />
          </div>
          <div className="flex flex-col">
            <span className="text-lg md:text-xl font-black tracking-tighter uppercase leading-none">
              Velo<span className="md:inline hidden">Track</span> <span className="text-sky-500 text-[10px] md:text-xs align-top font-bold">PRO</span>
            </span>
            <span className="text-[8px] md:text-[10px] text-slate-500 uppercase tracking-widest font-bold">Performance</span>
          </div>
        </div>

        <nav className="flex items-center gap-1 md:gap-2 bg-slate-800/50 p-1 rounded-xl border border-slate-700/50">
          <button 
            onClick={() => setView('active')}
            className={`px-3 md:px-4 py-1.5 md:py-2 rounded-lg text-[10px] md:text-xs font-bold transition-all ${view === 'active' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'}`}
          >
            ACTIVE
          </button>
          <button 
            onClick={() => setView('history')}
            className={`px-3 md:px-4 py-1.5 md:py-2 rounded-lg text-[10px] md:text-xs font-bold transition-all ${view === 'history' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'}`}
          >
            HISTORY
          </button>
        </nav>

        <div className="flex items-center gap-2 md:gap-6">
          <div className="hidden md:flex flex-col items-end">
            <span className="text-[10px] text-slate-500 uppercase tracking-widest font-bold">Battery Status</span>
            <span className="text-emerald-400 text-xs font-medium flex items-center gap-1">
              <Zap className="w-3 h-3 fill-current" /> OPTIMIZED • 100%
            </span>
          </div>
          <div className="w-10 h-10 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center cursor-pointer hover:bg-slate-700 transition-colors">
            <User className="w-5 h-5 text-slate-300" />
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {view === 'active' && (
          <>
            {/* Map Container */}
            <div className="relative flex-1 bg-slate-800 overflow-hidden group min-h-[30vh] lg:min-h-0">
              <MapContainer 
                center={currentCoords} 
                zoom={15} 
                className="h-full w-full grayscale-[0.5] invert-[0.9] hue-rotate-[200deg]"
                zoomControl={false}
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <ChangeView center={currentCoords} />
                {points.length > 1 && (
                  <Polyline 
                    positions={points.map(p => [p.latitude, p.longitude])} 
                    pathOptions={{ color: '#0ea5e9', weight: 6, lineCap: 'round', lineJoin: 'round' }}
                  />
                )}
                {points.length > 0 && <Marker position={currentCoords} />}
              </MapContainer>
              
              {/* Map Overlays */}
              <div className="absolute top-6 left-6 flex flex-col gap-3 z-[1000]">
                <div className="bg-slate-900/90 backdrop-blur-md border border-slate-700/50 p-4 rounded-2xl shadow-2xl w-72">
                  <h3 className="text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1 font-bold">Current Point</h3>
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 bg-sky-500 rounded-full animate-pulse"></div>
                    <p className="text-sm font-bold truncate">
                      {points.length > 0 ? `${points[points.length-1].latitude.toFixed(4)}, ${points[points.length-1].longitude.toFixed(4)}` : 'Wait for GPS...'}
                    </p>
                  </div>
                </div>
                {activeTrip && (
                  <div className="bg-slate-900/90 backdrop-blur-md border border-slate-700/50 p-4 rounded-2xl shadow-2xl w-48">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">GPS Accuracy</span>
                      <span className="text-xs font-mono text-emerald-400">HIGH</span>
                    </div>
                  </div>
                )}
              </div>

              {!activeTrip && (
                <div className="absolute inset-0 z-[1001] bg-slate-950/40 backdrop-blur-[2px] flex items-center justify-center p-8">
                  <motion.div 
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-slate-900/95 border border-slate-700 p-8 rounded-3xl shadow-2xl flex flex-col items-center text-center max-w-sm"
                  >
                    <div className="w-16 h-16 bg-sky-500/10 rounded-full flex items-center justify-center mb-6">
                      <Play className="w-8 h-8 text-sky-500 fill-current" />
                    </div>
                    <h2 className="text-2xl font-black mb-2 leading-tight">Ready for your ride?</h2>
                    <p className="text-slate-400 text-sm mb-8 leading-relaxed">VeloTrack Pro will track your route, speed, and distance in real-time with offline support.</p>
                    <button 
                      onClick={handleStartTrip}
                      className="w-full bg-sky-500 hover:bg-sky-400 text-slate-950 font-black py-4 rounded-2xl transition-all shadow-xl shadow-sky-500/20 active:scale-[0.98]"
                    >
                      START NEW SESSION
                    </button>
                  </motion.div>
                </div>
              )}
            </div>

            {/* Sidebar Dashboard */}
            <aside className="w-full lg:w-[420px] bg-slate-900 lg:border-l border-t lg:border-t-0 border-slate-800 p-6 md:p-8 flex flex-col lg:shrink-0 overflow-y-auto">
              {/* Primary Stat: Speed */}
              <div className="flex flex-col items-center mb-6 lg:mb-10">
                <span className="text-[10px] uppercase tracking-[0.3em] text-slate-500 mb-2 font-bold">Live Speed</span>
                <div className="flex items-baseline gap-2">
                  <span className="text-7xl md:text-8xl lg:text-9xl font-black tracking-tighter text-white tabular-nums drop-shadow-[0_0_20px_rgba(255,255,255,0.1)]">
                    {formatSpeed(metrics.currentSpeed)}
                  </span>
                  <span className="text-xl md:text-2xl font-black text-sky-500 uppercase">KM/H</span>
                </div>
                <div className="w-full h-1.5 bg-slate-800 mt-6 lg:mt-8 rounded-full overflow-hidden">
                  <motion.div 
                    className="h-full bg-gradient-to-r from-sky-600 to-sky-400"
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.min((metrics.currentSpeed * 3.6 / 60) * 100, 100)}%` }}
                  />
                </div>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-4">
                <MetricCard 
                  label="Distance" 
                  value={formatDistance(metrics.totalDistance)} 
                  unit="km" 
                  icon={<TrendingUp className="w-3 h-3" />}
                />
                <MetricCard 
                  label="Duration" 
                  value={formatTime(metrics.elapsedTime)} 
                />
                <MetricCard 
                  label="Avg Speed" 
                  value={formatSpeed(metrics.avgSpeed)} 
                  unit="km/h" 
                />
                <MetricCard 
                  label="Max Speed" 
                  value={formatSpeed(metrics.maxSpeed)} 
                  unit="km/h" 
                />
                
                {/* Performance Metrics */}
                <MetricCard 
                  label="Cadence" 
                  value={metrics.currentCadence.toString()} 
                  unit="rpm" 
                />
                <MetricCard 
                  label="Power" 
                  value={metrics.currentPower.toString()} 
                  unit="w" 
                />
                <MetricCard 
                  label="Heart Rate" 
                  value={metrics.currentHeartRate.toString()} 
                  unit="bpm" 
                />
                <MetricCard 
                  label="Kcal Est." 
                  value={(metrics.totalDistance * 0.03).toFixed(0)} 
                  unit="kcal" 
                />

                <div className="col-span-2 bg-slate-800/40 p-5 rounded-3xl border border-slate-700/30 flex items-center justify-between group hover:border-sky-500/30 transition-colors">
                   <div>
                     <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500 font-bold mb-1">Elevation Trend</p>
                     <p className="text-xl font-black">1.4% <span className="text-xs text-slate-500 font-bold uppercase tracking-widest ml-1">Grade</span></p>
                   </div>
                   <div className="w-28 h-10 flex items-end gap-1.5">
                     {[20, 40, 60, 45, 80, 50].map((h, i) => (
                       <div key={i} className={`w-2 rounded-full transition-all duration-500 bg-slate-700`} style={{ height: `${h}%` }}></div>
                     ))}
                   </div>
                </div>
              </div>

              {/* Control Panel */}
              {activeTrip && (
                <div className="mt-auto pt-8 flex gap-4">
                  <button 
                    onClick={handlePauseTrip}
                    className={`flex-1 ${activeTrip.status === 'paused' ? 'bg-emerald-500 hover:bg-emerald-400' : 'bg-amber-500 hover:bg-amber-400'} text-slate-900 font-black py-5 rounded-2xl flex items-center justify-center gap-2 transition-all shadow-lg active:scale-[0.98]`}
                  >
                    {activeTrip.status === 'active' ? (
                      <><Pause className="w-5 h-5 fill-current" /> PAUSE</>
                    ) : (
                      <><Play className="w-5 h-5 fill-current" /> RESUME</>
                    )}
                  </button>
                  <button 
                    onClick={handleEndTrip}
                    className="flex-1 bg-rose-600 hover:bg-rose-500 text-white font-black py-5 rounded-2xl flex items-center justify-center gap-2 transition-all shadow-lg shadow-rose-900/20 active:scale-[0.98]"
                  >
                    <Square className="w-5 h-5 fill-current" /> FINISH
                  </button>
                </div>
              )}
            </aside>
          </>
        )}

        {/* Toast Notifications */}
        <div className="fixed bottom-16 right-8 z-[2000] flex flex-col gap-3 pointer-events-none">
          <AnimatePresence>
            {toasts.map(toast => (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, x: 100, scale: 0.9 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.2 } }}
                className={`pointer-events-auto flex items-center gap-3 px-6 py-4 rounded-2xl shadow-2xl border backdrop-blur-md min-w-[280px] ${
                  toast.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                  toast.type === 'warning' ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' :
                  toast.type === 'error' ? 'bg-rose-500/10 border-rose-500/20 text-rose-400' :
                  'bg-sky-500/10 border-sky-500/20 text-sky-400'
                }`}
              >
                <div className={`p-2 rounded-lg ${
                  toast.type === 'success' ? 'bg-emerald-500/20' :
                  toast.type === 'warning' ? 'bg-amber-500/20' :
                  toast.type === 'error' ? 'bg-rose-500/20' :
                  'bg-sky-500/20'
                }`}>
                  {toast.icon || <Bell className="w-4 h-4" />}
                </div>
                <span className="text-[11px] font-black uppercase tracking-widest">{toast.message}</span>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        {view === 'history' && (
          <div className="flex-1 bg-slate-950 p-4 md:p-8 overflow-y-auto">
            <header className="mb-4 md:mb-8 flex flex-col md:flex-row md:justify-between md:items-end gap-4">
              <div>
                <h1 className="text-2xl md:text-4xl font-black tracking-tighter uppercase mb-1">Session History</h1>
                <p className="text-slate-400 text-[10px] md:text-sm font-medium tracking-wide uppercase">YOUR PREVIOUS BIKE RIDES AND ANALYTICS</p>
              </div>
              <div className="bg-slate-900 border border-slate-800 p-1.5 md:p-2 rounded-xl flex gap-2 w-fit">
                <div className="px-4 py-2 bg-sky-500 text-slate-950 rounded-lg text-[10px] font-black uppercase tracking-widest">MTB</div>
                <div className="px-4 py-2 text-slate-400 rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-slate-800 transition-colors">ROAD</div>
              </div>
            </header>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {history?.map(trip => (
                <motion.div 
                  layoutId={trip.id}
                  key={trip.id} 
                  className="bg-slate-900 border border-slate-800 p-6 rounded-[32px] group hover:border-sky-500/50 transition-all cursor-pointer relative overflow-hidden active:scale-[0.98]"
                  onClick={() => {
                    setSelectedTrip(trip);
                    setView('details');
                  }}
                >
                  <div className="flex justify-between items-start mb-6">
                    <div className="bg-slate-800/50 w-12 h-12 rounded-2xl flex items-center justify-center group-hover:bg-sky-500/10 transition-colors">
                      <MapPin className="w-6 h-6 text-slate-400 group-hover:text-sky-500" />
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-widest bg-emerald-500/10 text-emerald-400 px-3 py-1 rounded-full border border-emerald-500/20">
                      {trip.synced ? 'SYNCED' : 'PENDING'}
                    </span>
                  </div>
                  
                  <div className="mb-6">
                    <h2 className="text-xl font-black mb-1 leading-none">{new Date(trip.startTime).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</h2>
                    <p className="text-[10px] text-slate-500 font-bold uppercase tracking-[0.2em]">{new Date(trip.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} SESSION</p>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1">Distance</p>
                      <p className="text-lg font-black">{formatDistance(trip.totalDistance)} <span className="text-[10px] text-slate-500 uppercase ml-0.5">km</span></p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1">Time</p>
                      <p className="text-lg font-black">{trip.endTime ? formatTime(Math.floor((trip.endTime - trip.startTime)/1000)) : 'N/A'}</p>
                    </div>
                  </div>

                  <div className="absolute right-6 bottom-6 opacity-0 group-hover:opacity-100 transition-opacity">
                    <ChevronRight className="w-6 h-6 text-sky-500" />
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        )}

        {view === 'details' && selectedTrip && (
          <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
            <div className="flex-1 bg-slate-800 lg:border-r border-slate-800 relative min-h-[30vh] lg:min-h-0">
               <div className="absolute top-4 left-4 md:top-6 md:left-6 z-[1000]">
                  <button 
                    onClick={() => setView('history')}
                    className="bg-slate-900/90 backdrop-blur border border-slate-700 px-4 md:px-6 py-2 md:py-3 rounded-xl md:rounded-2xl text-[10px] md:text-xs font-black uppercase tracking-widest hover:bg-slate-800 transition-colors shadow-2xl flex items-center gap-2"
                  >
                    <ChevronRight className="w-3 h-3 md:w-4 md:h-4 rotate-180" /> <span className="md:inline hidden">BACK TO HISTORY</span><span className="md:hidden">BACK</span>
                  </button>
               </div>
               
               <MapContainer 
                center={selectedTripPoints.length > 0 ? [selectedTripPoints[0].latitude, selectedTripPoints[0].longitude] : [40.7128, -74.0060]} 
                zoom={14} 
                className="h-full w-full grayscale-[0.3] invert-[0.9] hue-rotate-[200deg]"
                zoomControl={false}
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                {selectedTripPoints.length > 0 && (
                  <>
                    <ChangeView center={[selectedTripPoints[0].latitude, selectedTripPoints[0].longitude]} />
                    <Polyline 
                      positions={selectedTripPoints.map(p => [p.latitude, p.longitude])} 
                      pathOptions={{ color: '#0ea5e9', weight: 6, lineCap: 'round', lineJoin: 'round' }}
                    />
                    <Marker position={[selectedTripPoints[0].latitude, selectedTripPoints[0].longitude]} />
                    <Marker position={[selectedTripPoints[selectedTripPoints.length - 1].latitude, selectedTripPoints[selectedTripPoints.length - 1].longitude]} />
                  </>
                )}
              </MapContainer>
            </div>
            <aside className="w-full lg:w-[420px] bg-slate-950 p-6 md:p-8 flex flex-col lg:shrink-0 lg:border-l border-t lg:border-t-0 border-slate-800/50 overflow-y-auto">
               <div className="mb-6 md:mb-10">
                 <h1 className="text-2xl md:text-3xl font-black tracking-tighter uppercase mb-1 leading-none">{new Date(selectedTrip.startTime).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} Ride</h1>
                 <p className="text-slate-500 text-[9px] md:text-[10px] font-black uppercase tracking-widest leading-loose">
                   {new Date(selectedTrip.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • 
                   {selectedTrip.synced ? <span className="text-emerald-500 ml-1">FULLY CLOUD SYNCED</span> : <span className="text-amber-500 ml-1">PENDING SYNC</span>}
                 </p>
               </div>
               
               <div className="grid grid-cols-2 gap-4 mb-8">
                 <MetricCard 
                  label="Distance" 
                  value={formatDistance(selectedTrip.totalDistance)} 
                  unit="km" 
                />
                 <MetricCard 
                  label="Duration" 
                  value={selectedTrip.endTime ? formatTime(Math.floor((selectedTrip.endTime - selectedTrip.startTime)/1000)) : '00:00:00'} 
                />
                 <MetricCard 
                  label="Avg Power" 
                  value={(selectedTrip.avgPower || 0).toString()} 
                  unit="w" 
                />
                 <MetricCard 
                  label="Avg Cadence" 
                  value={(selectedTrip.avgCadence || 0).toString()} 
                  unit="rpm" 
                />
               </div>

               <div className="space-y-4 px-1 mb-10">
                 <DetailItem label="Average Speed" value={`${formatSpeed(selectedTrip.avgSpeed)} km/h`} />
                 <DetailItem label="Maximum Speed" value={`${formatSpeed(selectedTrip.maxSpeed)} km/h`} />
                 <DetailItem label="Avg Heart Rate" value={`${selectedTrip.avgHeartRate || 0} bpm`} />
               </div>

               {/* Performance Charts */}
               <div className="mt-4 flex-1 flex flex-col min-h-[300px]">
                 <p className="text-[10px] uppercase font-black text-slate-500 tracking-widest mb-4">Performance Analysis</p>
                 <div className="flex-1 space-y-8 pb-10">
                    <div className="h-32 w-full">
                       <p className="text-[10px] text-sky-400 font-bold mb-1 uppercase tracking-tighter">Power Output (Watts)</p>
                       <ResponsiveContainer width="100%" height="100%">
                         <AreaChart data={selectedTripPoints.filter((_, i) => i % 5 === 0)}>
                           <defs>
                             <linearGradient id="colorPower" x1="0" y1="0" x2="0" y2="1">
                               <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.3}/>
                               <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0}/>
                             </linearGradient>
                           </defs>
                           <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1e293b" />
                           <XAxis dataKey="timestamp" hide />
                           <YAxis hide domain={['auto', 'auto']} />
                           <ChartTooltip 
                              contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', fontSize: '10px', color: '#fff' }}
                              labelStyle={{ display: 'none' }}
                           />
                           <Area type="monotone" dataKey="power" stroke="#0ea5e9" fillOpacity={1} fill="url(#colorPower)" />
                         </AreaChart>
                       </ResponsiveContainer>
                    </div>

                    <div className="h-32 w-full">
                       <p className="text-[10px] text-rose-400 font-bold mb-1 uppercase tracking-tighter">Heart Rate (BPM)</p>
                       <ResponsiveContainer width="100%" height="100%">
                         <AreaChart data={selectedTripPoints.filter((_, i) => i % 5 === 0)}>
                           <defs>
                             <linearGradient id="colorHR" x1="0" y1="0" x2="0" y2="1">
                               <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.3}/>
                               <stop offset="95%" stopColor="#f43f5e" stopOpacity={0}/>
                             </linearGradient>
                           </defs>
                           <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1e293b" />
                           <XAxis dataKey="timestamp" hide />
                           <YAxis hide domain={['auto', 'auto']} />
                           <ChartTooltip 
                              contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', fontSize: '10px', color: '#fff' }}
                              labelStyle={{ display: 'none' }}
                           />
                           <Area type="monotone" dataKey="heartRate" stroke="#f43f5e" fillOpacity={1} fill="url(#colorHR)" />
                         </AreaChart>
                       </ResponsiveContainer>
                    </div>
                 </div>
               </div>

               <div className="mt-auto pt-8 flex gap-3 shrink-0">
                 <button className="flex-1 bg-slate-900 hover:bg-slate-800 text-white font-black py-4 rounded-2xl border border-slate-800 transition-all uppercase tracking-widest text-[10px] flex items-center justify-center gap-2">
                   <Database className="w-4 h-4" /> GPX EXPORT
                 </button>
                 <button className="flex-1 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black py-4 rounded-2xl transition-all uppercase tracking-widest text-[10px] flex items-center justify-center gap-2">
                   <RefreshCw className="w-4 h-4" /> RE-SYNC
                 </button>
               </div>
            </aside>
          </div>
        )}
      </main>

      <footer className="h-auto md:h-10 bg-sky-500 py-2 md:py-0 px-4 md:px-8 flex flex-col md:flex-row items-center justify-between text-[8px] md:text-[10px] font-black text-slate-900 shrink-0 uppercase tracking-widest gap-2">
        <div className="flex items-center gap-4 md:gap-6">
          <button 
            onClick={() => performSync(true)}
            disabled={syncStatus.status === 'syncing'}
            className="flex items-center gap-2 hover:bg-slate-900/10 px-2 py-1 rounded transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${syncStatus.status === 'syncing' ? 'animate-spin' : ''}`} /> 
            {syncStatus.status === 'syncing' ? 'SYNCING...' : syncStatus.message || 'Status: Ready'}
          </button>
          <span className="hidden sm:flex items-center gap-2">
            <Database className="w-3 h-3" /> Offline Storage: Dexie
          </span>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <div className="w-1.5 h-1.5 bg-slate-950 rounded-full animate-pulse"></div>
            <span>STATE AUTO-SAVED</span>
          </div>
          <Settings className="w-3 h-3 md:w-4 md:h-4" />
        </div>
      </footer>
    </div>
  );
}

function MetricCard({ label, value, unit, icon }: { label: string, value: string, unit?: string, icon?: React.ReactNode }) {
  return (
    <div className="bg-slate-800/40 p-4 md:p-5 rounded-2xl md:rounded-3xl border border-slate-700/30 group hover:border-sky-500/30 transition-all duration-300">
      <p className="text-[8px] md:text-[10px] uppercase tracking-[0.2em] text-slate-500 font-bold mb-1 flex items-center justify-between">
        {label}
        {icon}
      </p>
      <p className="text-lg md:text-2xl font-black text-white leading-none truncate">
        {value} {unit && <span className="text-[10px] md:text-xs text-slate-500 font-black uppercase tracking-tighter ml-0.5">{unit}</span>}
      </p>
    </div>
  );
}

function DetailItem({ label, value }: { label: string, value: string }) {
  return (
    <div className="flex justify-between items-end border-b border-slate-800 pb-3 md:pb-4">
      <span className="text-[8px] md:text-[10px] uppercase tracking-[0.2em] text-slate-500 font-bold">{label}</span>
      <span className="text-lg md:text-xl font-black">{value}</span>
    </div>
  );
}
