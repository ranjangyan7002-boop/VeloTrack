import { db, type Trip } from '../db/schema';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';

export interface SyncResult {
  tripsSynced: number;
  pointsSynced: number;
  error?: string;
}

/**
 * Service to handle synchronization between local Dexie DB and Supabase.
 */
export const syncService = {
  /**
   * Syncs all completed, unsynced trips to Supabase.
   */
  async syncCompletedTrips(): Promise<SyncResult> {
    if (!isSupabaseConfigured) {
      return { tripsSynced: 0, pointsSynced: 0, error: 'Supabase URL or Key not configured in .env' };
    }

    try {
      const unsyncedTrips = await db.trips
        .where('status')
        .equals('completed')
        .and(trip => trip.synced === false)
        .toArray();

      if (unsyncedTrips.length === 0) {
        return { tripsSynced: 0, pointsSynced: 0 };
      }

      let tripsCount = 0;
      let pointsCount = 0;

      for (const trip of unsyncedTrips) {
        try {
          // 1. Fetch all points for this trip
          const points = await db.locationPoints
            .where('tripId')
            .equals(trip.id)
            .toArray();

          // 2. Upload trip summary to Supabase
          const { error: tripError } = await supabase
            .from('trips')
            .upsert({
              id: trip.id,
              start_time: new Date(trip.startTime).toISOString(),
              end_time: trip.endTime ? new Date(trip.endTime).toISOString() : null,
              total_distance: trip.totalDistance,
              max_speed: trip.maxSpeed,
              avg_speed: trip.avgSpeed,
              min_speed: trip.minSpeed,
              avg_cadence: trip.avgCadence,
              avg_power: trip.avgPower,
              avg_heart_rate: trip.avgHeartRate,
              status: trip.status
            });

          if (tripError) {
            if (tripError.message.includes("Could not find the table")) {
              throw new Error(`Supabase Setup Required: Please run the SQL schema in supabase_schema.sql to create the 'trips' table.`);
            }
            throw new Error(`Trip sync failed: ${tripError.message}`);
          }

          // 3. Upload points in batch (if any)
          if (points.length > 0) {
            const formattedPoints = points.map(p => ({
              trip_id: p.tripId,
              latitude: p.latitude,
              longitude: p.longitude,
              speed: p.speed,
              timestamp: new Date(p.timestamp).toISOString(),
              cadence: p.cadence,
              power: p.power,
              heart_rate: p.heartRate
            }));

            const { error: pointsError } = await supabase
              .from('location_points')
              .upsert(formattedPoints);

            if (pointsError) throw new Error(`Points sync failed: ${pointsError.message}`);
            pointsCount += points.length;
          }

          // 4. Mark as synced locally
          await db.trips.update(trip.id, { synced: true });
          tripsCount++;
        } catch (err) {
          console.error(`Error syncing trip ${trip.id}:`, err);
          let errorMsg = err instanceof Error ? err.message : 'Unknown error during sync';
          
          if (errorMsg.toLowerCase().includes('failed to fetch')) {
            errorMsg = 'Connection Error: Unable to reach Supabase. Ensure your Project is active and URL is correct.';
          }
          
          return { 
            tripsSynced: tripsCount, 
            pointsSynced: pointsCount, 
            error: errorMsg
          };
        }
      }

      return { tripsSynced: tripsCount, pointsSynced: pointsCount };
    } catch (err) {
      console.error('Outer sync loop error:', err);
      return { 
        tripsSynced: 0, 
        pointsSynced: 0, 
        error: err instanceof Error ? err.message : 'Critical sync error' 
      };
    }
  }
};
