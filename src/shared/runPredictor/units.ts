/** Unit conversions between the app's imperial job data and the engine's metric inputs. */
export const FT = 0.3048;                 // m per ft
export const LB = 0.45359237;             // kg per lb
export const IN = 25.4;                   // mm per inch
export const PCF = 16.018463;             // kg/m3 per lb/ft3
export const PPG = 119.826427;            // kg/m3 per lb/gal
export const G_ACCEL = 9.80665;

export const ftToM = (x: number) => x * FT;
export const mToFt = (x: number) => x / FT;
export const lbToKg = (x: number) => x * LB;
export const kgToLb = (x: number) => x / LB;
export const pcfToKgm3 = (x: number) => x * PCF;
export const ppgToKgm3 = (x: number) => x * PPG;
/** lb per 1000 ft  →  kg per 1000 m */
export const lbKftToKgKm = (x: number) => x * LB / FT;
export const kgKmToLbKft = (x: number) => x * FT / LB;
/** ft per 1000 ft per 1000 lbf  →  m per 1000 m per 5000 N */
export const stretchImpToSi = (x: number) => x * 5000 / (1000 * LB * G_ACCEL);
export const stretchSiToImp = (x: number) => x * (1000 * LB * G_ACCEL) / 5000;
/** psi acting on a wire of diameter d (inch) → force in kgf */
export const whpForceKgf = (psi: number, dIn: number) => lbToKg(psi * Math.PI * dIn * dIn / 4);

/** Solid steel wire from its diameter alone, used when WIREGUARD/wire_specs give no weight or stretch. */
export function steelWireDefaults(dIn: number, mblLb?: number) {
  const area = Math.PI * Math.pow(dIn * IN / 1000, 2) / 4;        // m2
  const wAir = area * 7850 * 1000;                                 // kg per 1000 m
  const wH2O = area * (7850 - 1000) * 1000;
  const E = 200e9;                                                 // Pa
  const stretch = 5000 / (E * area) * 1000;                        // m per 1000 m per 5000 N
  const breaking = mblLb ? lbToKg(mblLb) : NaN;
  return { wAir, wH2O, stretch, breaking };
}
