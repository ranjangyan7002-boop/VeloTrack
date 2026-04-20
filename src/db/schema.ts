import Dexie, { type Table } from 'dexie';

export interface LocationPoint {
  id?: number;
  tripId: string;
  latitude: number;
  longitude: number;
  speed: number; // in m/s
  timestamp: number;
  cadence?: number; // rpm
  power?: number; // watts
  heartRate?: number; // bpm
}

export interface Trip {
  id: string; // UUID or string ID
  startTime: number;
  endTime?: number;
  totalDistance: number; // in meters
  maxSpeed: number; // in m/s
  avgSpeed: number; // in m/s
  minSpeed?: number; // excluding 0
  avgCadence?: number;
  avgPower?: number;
  avgHeartRate?: number;
  status: 'active' | 'paused' | 'completed';
  synced: boolean;
}

export class VeloTrackDB extends Dexie {
  trips!: Table<Trip>;
  locationPoints!: Table<LocationPoint>;

  constructor() {
    super('VeloTrackDB');
    this.version(1).stores({
      trips: 'id, startTime, status, synced',
      locationPoints: '++id, tripId, timestamp'
    });
  }
}

export const db = new VeloTrackDB();
