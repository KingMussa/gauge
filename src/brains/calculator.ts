// ============================================================================
// GAUGE CALCULATOR BRAIN
// Mayhem OS — Field Intelligence Engine
// Embedded in Cloudflare Worker. Zero external dependencies. Works offline.
// ============================================================================

export interface CalcResult {
  value: number;
  unit: string;
  formula: string;
  steps: string[];
  related?: string[];
}

export interface OffsetInput {
  rise: number;      // inches
  run: number;       // inches
  angle?: number;    // degrees, default 45
}

export interface RollingOffsetInput {
  rise: number;
  run: number;
  roll: number;      // lateral offset
  angle?: number;    // degrees, default 45
}

export interface TakeoutInput {
  diameter: number;  // nominal pipe size (inches)
  fittingType: '90' | '45' | 'tee' | 'cap' | 'coupling';
  schedule?: number; // 40, 80, etc. default 40
}

// ============================================================================
// PIPEFITTER MATH
// ============================================================================

export class PipefitterMath {

  /**
   * Simple Offset Calculator
   * Given rise and run, calculate travel length for any angle
   * Formula: travel = offset / sin(angle)
   * where offset = sqrt(rise² + run²) for simple offset
   * For 45°: travel = offset × 1.414
   */
  static offset(input: OffsetInput): CalcResult {
    const { rise, run, angle = 45 } = input;
    const offset = Math.sqrt(rise ** 2 + run ** 2);
    const angleRad = (angle * Math.PI) / 180;
    const travel = offset / Math.sin(angleRad);
    const set = offset / Math.tan(angleRad);

    return {
      value: travel,
      unit: 'inches',
      formula: `travel = offset / sin(${angle}°) where offset = √(rise² + run²)`,
      steps: [
        `Offset = √(${rise}² + ${run}²) = √(${rise**2} + ${run**2}) = ${offset.toFixed(3)} in`,
        `Travel = ${offset.toFixed(3)} / sin(${angle}°) = ${offset.toFixed(3)} / ${Math.sin(angleRad).toFixed(4)} = ${travel.toFixed(3)} in`,
        `Set (advance) = ${offset.toFixed(3)} / tan(${angle}°) = ${set.toFixed(3)} in`,
        `**Cut length = travel - (2 × takeouts)**`,
      ],
      related: ['Use /takeout to get fitting takeouts for your pipe size'],
    };
  }

  /**
   * Rolling Offset Calculator
   * 3D offset: rise, run, and roll (lateral offset)
   * True offset = √(rise² + run² + roll²)
   * Travel = true offset / sin(angle)
   */
  static rollingOffset(input: RollingOffsetInput): CalcResult {
    const { rise, run, roll, angle = 45 } = input;
    const trueOffset = Math.sqrt(rise ** 2 + run ** 2 + roll ** 2);
    const angleRad = (angle * Math.PI) / 180;
    const travel = trueOffset / Math.sin(angleRad);

    return {
      value: travel,
      unit: 'inches',
      formula: `travel = √(rise² + run² + roll²) / sin(${angle}°)`,
      steps: [
        `True Offset = √(${rise}² + ${run}² + ${roll}²) = √(${rise**2} + ${run**2} + ${roll**2}) = ${trueOffset.toFixed(3)} in`,
        `Travel = ${trueOffset.toFixed(3)} / sin(${angle}°) = ${travel.toFixed(3)} in`,
        `Rolling Offset = √(rise² + roll²) = √(${rise**2} + ${roll**2}) = ${Math.sqrt(rise**2 + roll**2).toFixed(3)} in`,
      ],
      related: ['For simple 2D offset, use /offset'],
    };
  }

  /**
   * Fitting Takeout Calculator
   * Uses standard dimensions for common fittings
   * Center-to-end dimensions based on nominal pipe size and schedule
   */
  static takeout(input: TakeoutInput): CalcResult {
    const { diameter, fittingType, schedule = 40 } = {
      ...input,
      fittingType: input.fittingType.toLowerCase() as TakeoutInput['fittingType'],
    };

    // Standard takeout table (center-to-end, inches) — Schedule 40
    // These are approximate; real world varies by manufacturer
    const schedule40Takeouts: Record<string, Record<string, number>> = {
      '0.5': { '90': 1.5, '45': 0.75, 'tee': 1.5, 'cap': 0.75, 'coupling': 0.5 },
      '0.75': { '90': 1.5, '45': 0.88, 'tee': 1.5, 'cap': 0.75, 'coupling': 0.5 },
      '1': { '90': 1.75, '45': 1.0, 'tee': 1.75, 'cap': 1.0, 'coupling': 0.5 },
      '1.25': { '90': 2.25, '45': 1.25, 'tee': 2.25, 'cap': 1.25, 'coupling': 0.5 },
      '1.5': { '90': 2.5, '45': 1.38, 'tee': 2.5, 'cap': 1.38, 'coupling': 0.5 },
      '2': { '90': 3.0, '45': 1.75, 'tee': 3.0, 'cap': 1.75, 'coupling': 0.75 },
      '2.5': { '90': 3.5, '45': 2.0, 'tee': 3.5, 'cap': 2.0, 'coupling': 0.75 },
      '3': { '90': 4.0, '45': 2.25, 'tee': 4.0, 'cap': 2.25, 'coupling': 1.0 },
      '4': { '90': 5.0, '45': 2.75, 'tee': 5.0, 'cap': 2.75, 'coupling': 1.0 },
      '6': { '90': 7.5, '45': 4.0, 'tee': 7.5, 'cap': 4.0, 'coupling': 1.5 },
      '8': { '90': 9.0, '45': 5.0, 'tee': 9.0, 'cap': 5.0, 'coupling': 2.0 },
      '10': { '90': 11.0, '45': 6.0, 'tee': 11.0, 'cap': 6.0, 'coupling': 2.5 },
      '12': { '90': 13.0, '45': 7.0, 'tee': 13.0, 'cap': 7.0, 'coupling': 3.0 },
    };

    const key = diameter.toString();
    const takeout = schedule40Takeouts[key]?.[fittingType];

    if (!takeout) {
      throw new Error(`No takeout data for ${diameter}" ${fittingType} Schedule ${schedule}. Check /ref for manufacturer specs.`);
    }

    // Schedule 80 adjustment (roughly 10-15% more for larger pipes)
    const adjustedTakeout = schedule === 80 ? takeout * 1.12 : takeout;

    return {
      value: adjustedTakeout,
      unit: 'inches (center-to-end)',
      formula: `takeout = CTE for ${diameter}" ${fittingType} Sch ${schedule}`,
      steps: [
        `Base CTE (Sch 40): ${takeout} in`,
        schedule === 80 ? `Adjusted for Sch 80: ${takeout} × 1.12 = ${adjustedTakeout.toFixed(3)} in` : `Schedule 40 — no adjustment needed`,
        `**For two fittings: total takeout = ${(adjustedTakeout * 2).toFixed(3)} in**`,
        `**Cut length = center-to-center distance - total takeout**`,
      ],
      related: ['Use /offset to calculate travel length'],
    };
  }

  /**
   * Pipe Stretch / Gain Calculator
   * When pipe is bent, the neutral axis stretches
   */
  static pipeStretch(angle: number, radius: number): CalcResult {
    const angleRad = (angle * Math.PI) / 180;
    const arcLength = radius * angleRad;
    const chordLength = 2 * radius * Math.sin(angleRad / 2);
    const stretch = arcLength - chordLength;

    return {
      value: stretch,
      unit: 'inches',
      formula: `stretch = arc_length - chord_length`,
      steps: [
        `Arc Length = ${radius} × ${angle}° × π/180 = ${arcLength.toFixed(3)} in`,
        `Chord Length = 2 × ${radius} × sin(${angle/2}°) = ${chordLength.toFixed(3)} in`,
        `Stretch/Gain = ${arcLength.toFixed(3)} - ${chordLength.toFixed(3)} = ${stretch.toFixed(3)} in`,
        `**Add this to your cut length for bent pipe**`,
      ],
    };
  }

  /**
   * Center-to-Center to Cut Length
   */
  static cutLength(centerToCenter: number, takeout1: number, takeout2: number): CalcResult {
    const cut = centerToCenter - takeout1 - takeout2;
    return {
      value: cut,
      unit: 'inches',
      formula: `cut = C-C - takeout1 - takeout2`,
      steps: [
        `Center-to-Center = ${centerToCenter} in`,
        `Takeout Fitting 1 = ${takeout1} in`,
        `Takeout Fitting 2 = ${takeout2} in`,
        `Cut Length = ${centerToCenter} - ${takeout1} - ${takeout2} = ${cut.toFixed(3)} in`,
      ],
    };
  }
}

// ============================================================================
// HVAC / HYDRONICS CONVERSIONS
// ============================================================================

export class HVACMath {

  /**
   * PSI to Feet of Head
   * 1 PSI = 2.31 ft of head (water, SG=1.0)
   * Formula: head = psi × 2.31 / SG
   */
  static psiToHead(psi: number, specificGravity = 1.0): CalcResult {
    const head = psi * 2.31 / specificGravity;
    return {
      value: head,
      unit: 'feet of head',
      formula: `head = psi × 2.31 / SG`,
      steps: [
        `Head = ${psi} × 2.31 / ${specificGravity}`,
        `Head = ${head.toFixed(2)} ft`,
        `**For water (SG=1.0): 1 PSI ≈ 2.31 ft head**`,
        `**For glycol (SG≈1.1): 1 PSI ≈ 2.10 ft head**`,
      ],
    };
  }

  /**
   * Feet of Head to PSI
   */
  static headToPsi(feet: number, specificGravity = 1.0): CalcResult {
    const psi = feet * specificGravity / 2.31;
    return {
      value: psi,
      unit: 'PSI',
      formula: `psi = head × SG / 2.31`,
      steps: [
        `PSI = ${feet} × ${specificGravity} / 2.31`,
        `PSI = ${psi.toFixed(2)}`,
      ],
    };
  }

  /**
   * BTU/hr to Refrigeration Tons
   * 1 ton = 12,000 BTU/hr
   */
  static btuToTons(btuHr: number): CalcResult {
    const tons = btuHr / 12000;
    return {
      value: tons,
      unit: 'refrigeration tons',
      formula: `tons = BTU/hr / 12,000`,
      steps: [
        `Tons = ${btuHr} / 12,000`,
        `Tons = ${tons.toFixed(3)}`,
        `**Rule of thumb: 1 ton ≈ 400 CFM**`,
      ],
    };
  }

  /**
   * Tons to BTU/hr
   */
  static tonsToBtu(tons: number): CalcResult {
    const btu = tons * 12000;
    return {
      value: btu,
      unit: 'BTU/hr',
      formula: `BTU/hr = tons × 12,000`,
      steps: [
        `BTU/hr = ${tons} × 12,000`,
        `BTU/hr = ${btu.toLocaleString()}`,
      ],
    };
  }

  /**
   * Calculate ΔT from BTU/hr and CFM
   * Formula: ΔT = BTU/hr / (CFM × 1.08)
   */
  static deltaT(btuHr: number, cfm: number): CalcResult {
    const dt = btuHr / (cfm * 1.08);
    return {
      value: dt,
      unit: '°F',
      formula: `ΔT = BTU/hr / (CFM × 1.08)`,
      steps: [
        `ΔT = ${btuHr} / (${cfm} × 1.08)`,
        `ΔT = ${btuHr} / ${(cfm * 1.08).toFixed(1)}`,
        `ΔT = ${dt.toFixed(2)}°F`,
        `**Typical chilled water ΔT: 10-12°F**`,
        `**Typical hot water ΔT: 20-30°F**`,
      ],
    };
  }

  /**
   * GPM from BTU/hr and ΔT
   * Formula: GPM = BTU/hr / (ΔT × 500)
   */
  static gpmFromBtu(btuHr: number, deltaT = 10): CalcResult {
    const gpm = btuHr / (deltaT * 500);
    return {
      value: gpm,
      unit: 'GPM',
      formula: `GPM = BTU/hr / (ΔT × 500)`,
      steps: [
        `GPM = ${btuHr} / (${deltaT} × 500)`,
        `GPM = ${btuHr} / ${deltaT * 500}`,
        `GPM = ${gpm.toFixed(2)}`,
        `**At ΔT=${deltaT}°F**`,
      ],
    };
  }

  /**
   * CFM per Ton check
   */
  static cfmPerTon(cfm: number, tons: number): CalcResult {
    const ratio = cfm / tons;
    return {
      value: ratio,
      unit: 'CFM/ton',
      formula: `CFM/ton = CFM / tons`,
      steps: [
        `CFM/ton = ${cfm} / ${tons}`,
        `CFM/ton = ${ratio.toFixed(1)}`,
        ratio >= 350 && ratio <= 450
          ? `**✓ Within normal range (350-450 CFM/ton)**`
          : `**⚠ Outside normal range. Check design specs.**`,
      ],
    };
  }
}

// ============================================================================
// TORQUE & PRESSURE
// ============================================================================

export class TorqueEngine {

  /**
   * Standard bolt torque table (ft-lb) — dry, unlubricated
   * Source: ASME B31.1 / general industry standards
   */
  private static boltTorqueTable: Record<string, Record<string, number>> = {
    '1/4': { '2': 4, '5': 6, '8': 8 },
    '5/16': { '2': 8, '5': 12, '8': 17 },
    '3/8': { '2': 15, '5': 23, '8': 31 },
    '7/16': { '2': 24, '5': 36, '8': 49 },
    '1/2': { '2': 37, '5': 55, '8': 75 },
    '9/16': { '2': 53, '5': 79, '8': 107 },
    '5/8': { '2': 73, '5': 110, '8': 150 },
    '3/4': { '2': 128, '5': 192, '8': 260 },
    '7/8': { '2': 205, '5': 308, '8': 420 },
    '1': { '2': 305, '5': 458, '8': 625 },
    '1-1/8': { '2': 430, '5': 645, '8': 880 },
    '1-1/4': { '2': 595, '5': 890, '8': 1215 },
    '1-1/2': { '2': 970, '5': 1455, '8': 1980 },
  };

  static boltTorque(diameter: string, grade: string): CalcResult {
    const torque = this.boltTorqueTable[diameter]?.[grade];
    if (!torque) {
      throw new Error(`No torque data for ${diameter}" Grade ${grade}. Check /ref for spec.`);
    }
    return {
      value: torque,
      unit: 'ft-lb (dry, unlubricated)',
      formula: `ASME B31.1 standard torque for ${diameter}" Grade ${grade}`,
      steps: [
        `Bolt: ${diameter}" diameter`,
        `Grade: ${grade} (${grade === '2' ? 'low carbon' : grade === '5' ? 'medium carbon' : 'alloy steel'})`,
        `Torque = ${torque} ft-lb`,
        `**Lubricated bolts: reduce by 20%**`,
        `**Always verify with project spec — this is reference only**`,
      ],
    };
  }

  /**
   * Flange torque by NPS and class rating
   * Approximate values — ALWAYS verify with project spec
   */
  static flangeTorque(nps: number, classRating: 150 | 300 | 600): CalcResult {
    const table: Record<string, Record<string, number>> = {
      '0.5': { '150': 15, '300': 20, '600': 25 },
      '0.75': { '150': 20, '300': 30, '600': 40 },
      '1': { '150': 30, '300': 45, '600': 60 },
      '1.5': { '150': 45, '300': 70, '600': 90 },
      '2': { '150': 60, '300': 90, '600': 120 },
      '3': { '150': 90, '300': 135, '600': 180 },
      '4': { '150': 120, '300': 180, '600': 240 },
      '6': { '150': 180, '300': 270, '600': 360 },
      '8': { '150': 240, '300': 360, '600': 480 },
      '10': { '150': 300, '300': 450, '600': 600 },
      '12': { '150': 360, '300': 540, '600': 720 },
    };

    const key = nps.toString();
    const torque = table[key]?.[classRating.toString()];
    if (!torque) {
      throw new Error(`No flange torque data for ${nps}" Class ${classRating}.`);
    }

    return {
      value: torque,
      unit: 'ft-lb (approximate)',
      formula: `Flange torque for ${nps}" NPS, Class ${classRating}`,
      steps: [
        `Nominal Pipe Size: ${nps}"`,
        `Pressure Class: ${classRating}`,
        `Reference Torque: ${torque} ft-lb`,
        `**⚠ ALWAYS verify with ACCO project spec or flange manufacturer data**`,
        `**Torque pattern: star/crisscross in 3 passes (30%, 60%, 100%)**`,
      ],
    };
  }

  /**
   * Torque unit conversion
   */
  static convertTorque(value: number, from: 'ft-lb' | 'nm' | 'in-lb', to: 'ft-lb' | 'nm' | 'in-lb'): CalcResult {
    const toNm: Record<string, number> = {
      'ft-lb': 1.35582,
      'nm': 1,
      'in-lb': 0.112985,
    };
    const nm = value * toNm[from];
    const result = nm / toNm[to];

    return {
      value: result,
      unit: to,
      formula: `${value} ${from} → ${to}`,
      steps: [
        `Convert to Nm: ${value} × ${toNm[from]} = ${nm.toFixed(3)} Nm`,
        `Convert to ${to}: ${nm.toFixed(3)} / ${toNm[to]} = ${result.toFixed(3)} ${to}`,
      ],
    };
  }
}

// ============================================================================
// UNIT CONVERTER (General)
// ============================================================================

export class UnitConverter {

  static convert(value: number, from: string, to: string): CalcResult {
    const conversions: Record<string, Record<string, number>> = {
      // Pressure
      'psi': { 'bar': 0.0689476, 'kpa': 6.89476, 'psig': 1, 'ft-head': 2.31 },
      'bar': { 'psi': 14.5038, 'kpa': 100, 'ft-head': 33.455 },
      'kpa': { 'psi': 0.145038, 'bar': 0.01, 'ft-head': 0.33455 },
      'ft-head': { 'psi': 0.4335, 'bar': 0.02989, 'kpa': 2.989 },

      // Temperature
      'f': { 'c': -17.222, 'k': 255.372 },  // offset formulas handled separately
      'c': { 'f': 33.8, 'k': 274.15 },

      // Length
      'in': { 'mm': 25.4, 'ft': 0.08333, 'm': 0.0254 },
      'ft': { 'in': 12, 'mm': 304.8, 'm': 0.3048 },
      'mm': { 'in': 0.03937, 'ft': 0.003281, 'm': 0.001 },
      'm': { 'in': 39.37, 'ft': 3.281, 'mm': 1000 },

      // Flow
      'gpm': { 'lps': 0.06309, 'cfm': 0.1337 },
      'lps': { 'gpm': 15.85, 'cfm': 2.119 },
      'cfm': { 'gpm': 7.481, 'lps': 0.472 },
    };

    from = from.toLowerCase();
    to = to.toLowerCase();

    // Temperature needs special handling (offsets, not just multiplication)
    if (from === 'f' && to === 'c') {
      const result = (value - 32) * 5/9;
      return { value: result, unit: '°C', formula: '°C = (°F - 32) × 5/9', steps: [`(${value} - 32) × 5/9 = ${result.toFixed(2)}°C`] };
    }
    if (from === 'c' && to === 'f') {
      const result = (value * 9/5) + 32;
      return { value: result, unit: '°F', formula: '°F = (°C × 9/5) + 32', steps: [`(${value} × 9/5) + 32 = ${result.toFixed(2)}°F`] };
    }
    if (from === 'f' && to === 'k') {
      const result = (value - 32) * 5/9 + 273.15;
      return { value: result, unit: 'K', formula: 'K = (°F - 32) × 5/9 + 273.15', steps: [`(${value} - 32) × 5/9 + 273.15 = ${result.toFixed(2)} K`] };
    }
    if (from === 'c' && to === 'k') {
      const result = value + 273.15;
      return { value: result, unit: 'K', formula: 'K = °C + 273.15', steps: [`${value} + 273.15 = ${result.toFixed(2)} K`] };
    }

    const factor = conversions[from]?.[to];
    if (!factor) {
      throw new Error(`Conversion from ${from} to ${to} not supported. Try /help for available units.`);
    }

    const result = value * factor;
    return {
      value: result,
      unit: to,
      formula: `${value} ${from} × ${factor} = ${result.toFixed(4)} ${to}`,
      steps: [`${value} ${from} × ${factor} = ${result.toFixed(4)} ${to}`],
    };
  }
}

// ============================================================================
// MASTER ROUTER — Intent Classification
// ============================================================================

export class GaugeCalculator {

  static route(query: string): { type: string; result?: CalcResult; error?: string } {
    const q = query.toLowerCase().trim();

    try {
      // Rolling offset
      const rollingMatch = q.match(/\brolling(?:\s+offset)?\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?/);
      if (rollingMatch) {
        const rise = parseFloat(rollingMatch[1]);
        const run = parseFloat(rollingMatch[2]);
        const roll = parseFloat(rollingMatch[3]);
        const angle = parseFloat(rollingMatch[4] || '45');
        return { type: 'rolling_offset', result: PipefitterMath.rollingOffset({ rise, run, roll, angle }) };
      }
      if (q.includes('rolling')) {
        return { type: 'error', error: 'Usage: /rolling <rise> <run> <roll> [angle]' };
      }

      // Offset patterns
      const offsetMatch = q.match(/\boffset\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?/);
      if (offsetMatch) {
        const rise = parseFloat(offsetMatch[1]);
        const run = parseFloat(offsetMatch[2]);
        const angle = parseFloat(offsetMatch[3] || '45');
        return { type: 'offset', result: PipefitterMath.offset({ rise, run, angle }) };
      }
      if (q.includes('offset')) {
        return { type: 'error', error: 'Usage: /offset <rise> <run> [angle]' };
      }

      // Takeout
      const takeoutMatch = q.match(/\btakeout(?:\s+for)?\s+(\d+(?:\.\d+)?)(?:\s*(?:in|inch|inches|"))?\s+(90|45|tee|cap|coupling)/);
      if (takeoutMatch) {
        const dia = parseFloat(takeoutMatch[1]);
        const type = takeoutMatch[2] as TakeoutInput['fittingType'];
        return { type: 'takeout', result: PipefitterMath.takeout({ diameter: dia, fittingType: type }) };
      }
      if (q.includes('takeout')) {
        return { type: 'error', error: 'Usage: /takeout <diameter> <90|45|tee|cap|coupling>' };
      }

      // PSI to head
      const psiMatch = q.match(/(\d+(?:\.\d+)?)\s*psi\s+(?:(?:to|→)\s*)?(?:ft[\s-]?head|feet[\s-]?head|head)/);
      if (psiMatch) {
        const psi = parseFloat(psiMatch[1]);
        return { type: 'psi_to_head', result: HVACMath.psiToHead(psi) };
      }
      if (q.includes('psi') && q.includes('head')) {
        return { type: 'error', error: 'Usage: convert <PSI> psi to feet of head' };
      }

      // BTU to tons
      const btuMatch = q.match(/(\d+(?:,?\d+)*)\s*(?:btu|btu\/hr)\s+(?:to|→)\s*(?:tons?|tonnage)/);
      if (btuMatch) {
        const btu = parseInt(btuMatch[1].replace(/,/g, ''));
        return { type: 'btu_to_tons', result: HVACMath.btuToTons(btu) };
      }
      if (q.includes('btu') && q.includes('ton')) {
        return { type: 'error', error: 'Usage: <BTU/hr> btu to tons' };
      }

      // Delta T
      const dtMatch = q.match(/delta[\s-]?t\s+(\d+(?:,?\d+)*)\s+(\d+(?:,?\d+)*)/);
      if (dtMatch) {
        const btu = parseInt(dtMatch[1].replace(/,/g, ''));
        const cfm = parseInt(dtMatch[2].replace(/,/g, ''));
        return { type: 'delta_t', result: HVACMath.deltaT(btu, cfm) };
      }
      if (q.includes('delta t')) {
        return { type: 'error', error: 'Usage: delta-t <BTU/hr> <CFM>' };
      }

      // GPM from BTU
      const gpmMatch = q.match(/gpm\s+(?:from|for)\s+(\d+(?:,?\d+)*)(?:\s+(\d+))?/);
      if (gpmMatch) {
        const btu = parseInt(gpmMatch[1].replace(/,/g, ''));
        const dt = parseInt(gpmMatch[2] || '10');
        return { type: 'gpm', result: HVACMath.gpmFromBtu(btu, dt) };
      }
      if (q.includes('gpm') && q.includes('btu')) {
        return { type: 'error', error: 'Usage: gpm from <BTU/hr> [delta-T]' };
      }

      // Torque
      const torqueMatch = q.match(/torque\s+(\d\/\d|\d+-?\d*\/\d+)\s+(?:grade\s+)?(\d)/);
      if (torqueMatch) {
        const dia = torqueMatch[1];
        const grade = torqueMatch[2];
        return { type: 'bolt_torque', result: TorqueEngine.boltTorque(dia, grade) };
      }
      if (q.includes('torque') && !q.includes('flange')) {
        return { type: 'error', error: 'Usage: /torque <bolt diameter> <grade>' };
      }

      // Flange torque
      const flangeMatch = q.match(/flange\s+(\d+(?:\.\d+)?)\s+(?:inch\s+)?(?:class\s+)?(\d+)/);
      if (flangeMatch) {
        const nps = parseFloat(flangeMatch[1]);
        const cls = parseInt(flangeMatch[2]) as 150 | 300 | 600;
        return { type: 'flange_torque', result: TorqueEngine.flangeTorque(nps, cls) };
      }
      if (q.includes('flange')) {
        return { type: 'error', error: 'Usage: /flange <NPS> <150|300|600>' };
      }

      // Generic convert
      const convertMatch = q.match(/\bconvert\s+(\d+(?:\.\d+)?)\s+([a-z-]+)\s+(?:(?:to|→)\s+)?([a-z-]+)/);
      if (convertMatch) {
        const val = parseFloat(convertMatch[1]);
        const from = convertMatch[2];
        const to = convertMatch[3];
        return { type: 'convert', result: UnitConverter.convert(val, from, to) };
      }
      if (q.includes('convert')) {
        return { type: 'error', error: 'Usage: /convert <value> <from-unit> <to-unit>' };
      }

      return { type: 'unknown', error: 'Not a recognized calculation. Try /help for commands.' };

    } catch (err: any) {
      return { type: 'error', error: err.message };
    }
  }
}
