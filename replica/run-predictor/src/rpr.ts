/**
 * SmartOffice .rpr file (Run Predictor report, consumed by SmartMonitor/WinchMonitor as the predicted-tension overlay).
 * Format reverse-engineered from a SmartOffice v1.32 output (fixtures/LOC1_WELL1.rpr), little endian:
 *   header, 128 bytes:  'rpr' 0x00 ×5 | int32 unix time @8 | int32 100 @12 | int32 0 @16 | int32 recordSize=28 @20 | int32 count @24 | zero pad
 *   records, 28 bytes:  int32 depth [mm], RIH [g], POOH [g], RIH low [g], RIH high [g], POOH low [g], POOH high [g]
 * Target path in the app: src/shared/runPredictor/rpr.ts
 */
import type { RunPredictorResult } from './types';

export const RPR_HEADER = 128;
export const RPR_RECORD = 28;

export interface RprRecord { D: number; rih: number; pooh: number; rihLo: number; rihHi: number; poohLo: number; poohHi: number }

export function writeRpr(res: RunPredictorResult, time: Date = new Date()): ArrayBuffer {
  const n = res.rows.length;
  const buf = new ArrayBuffer(RPR_HEADER + RPR_RECORD * n);
  const dv = new DataView(buf);
  dv.setUint8(0, 0x72); dv.setUint8(1, 0x70); dv.setUint8(2, 0x72);
  dv.setInt32(8, Math.floor(time.getTime() / 1000), true);
  dv.setInt32(12, 100, true);
  dv.setInt32(20, RPR_RECORD, true);
  dv.setInt32(24, n, true);
  res.rows.forEach((r, i) => {
    const L = res.limits ? res.limits[i] : null;
    const o = RPR_HEADER + RPR_RECORD * i;
    const v = [r.D * 1000, r.rih * 1000, r.pooh * 1000,
      (L ? L.rihLo : r.rih) * 1000, (L ? L.rihHi : r.rih) * 1000, (L ? L.poohLo : r.pooh) * 1000, (L ? L.poohHi : r.pooh) * 1000];
    v.forEach((x, k) => dv.setInt32(o + 4 * k, Math.round(x), true));
  });
  return buf;
}

export function readRpr(buf: ArrayBuffer): { time: Date; rows: RprRecord[] } {
  const dv = new DataView(buf);
  if (dv.getUint8(0) !== 0x72 || dv.getUint8(1) !== 0x70 || dv.getUint8(2) !== 0x72) throw new Error('not an rpr file');
  const n = dv.getInt32(24, true);
  const rs = dv.getInt32(20, true) || RPR_RECORD;
  const rows: RprRecord[] = [];
  for (let i = 0; i < n; i++) {
    const o = RPR_HEADER + rs * i;
    rows.push({
      D: dv.getInt32(o, true) / 1000, rih: dv.getInt32(o + 4, true) / 1000, pooh: dv.getInt32(o + 8, true) / 1000,
      rihLo: dv.getInt32(o + 12, true) / 1000, rihHi: dv.getInt32(o + 16, true) / 1000,
      poohLo: dv.getInt32(o + 20, true) / 1000, poohHi: dv.getInt32(o + 24, true) / 1000,
    });
  }
  return { time: new Date(dv.getInt32(8, true) * 1000), rows };
}
