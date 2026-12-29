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
  run: number;       // inches of room along the pipe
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
  fittingType: '90' | '45' | 'tee' | 'cap';
}

// ASME B16.9 butt-weld dimensions in inches: long-radius 90 and 45 center-to-end,
// straight tee center-to-end, and standard cap length. The same for every schedule.
const BUTT_WELD_TAKEOUTS: Record<string, Record<TakeoutInput['fittingType'], number>> = {
  '0.5': { '90': 1.5, '45': 0.625, tee: 1, cap: 1 },
  '0.75': { '90': 1.5, '45': 0.75, tee: 1.125, cap: 1 },
  '1': { '90': 1.5, '45': 0.875, tee: 1.5, cap: 1.5 },
  '1.25': { '90': 1.875, '45': 1, tee: 1.875, cap: 1.5 },
  '1.5': { '90': 2.25, '45': 1.125, tee: 2.25, cap: 1.5 },
  '2': { '90': 3, '45': 1.375, tee: 2.5, cap: 1.5 },
  '2.5': { '90': 3.75, '45': 1.75, tee: 3, cap: 1.5 },
  '3': { '90': 4.5, '45': 2, tee: 3.375, cap: 2 },
  '4': { '90': 6, '45': 2.5, tee: 4.125, cap: 2.5 },
  '6': { '90': 9, '45': 3.75, tee: 5.625, cap: 3.5 },
  '8': { '90': 12, '45': 5, tee: 7, cap: 4 },
  '10': { '90': 15, '45': 6.25, tee: 8.5, cap: 5 },
  '12': { '90': 18, '45': 7.5, tee: 10, cap: 6 },
};

function solveOffset(offset: number, run: number, angle: number): { travel: number; advance: number; steps: string[] } {
  if (!(offset > 0)) throw new Error('The offset has to be more than 0.');
  if (!(angle > 0 && angle <= 90)) throw new Error('The fitting angle has to be between 0 and 90 degrees.');
  const radians = (angle * Math.PI) / 180;
  const travel = offset / Math.sin(radians);
  const advance = angle === 90 ? 0 : offset / Math.tan(radians);
  const spare = run - advance;
  const steps = spare < -0.001
    ? [`⚠️ Doesn't fit: ${angle}° fittings need ${advance.toFixed(3)} in of run and you have ${run} in`]
    : [`Straight pipe left in the run = ${Math.max(0, spare).toFixed(3)} in`];
  return { travel, advance, steps };
}

// ============================================================================
// PIPEFITTER MATH
// ============================================================================

export class PipefitterMath {

  /**
   * Simple offset. Rise and fitting angle set the travel; run is the room
   * available along the pipe, so it only decides whether the offset fits.
   */
  static offset(input: OffsetInput): CalcResult {
    const { rise, run, angle = 45 } = input;
    const { travel, advance, steps } = solveOffset(rise, run, angle);
    return {
      value: travel,
      unit: 'inches (center-to-center)',
      formula: `travel = rise / sin(${angle}°)`,
      steps: [
        `Travel = ${rise} / sin(${angle}°) = ${travel.toFixed(3)} in`,
        `Advance = ${rise} / tan(${angle}°) = ${advance.toFixed(3)} in`,
        ...steps,
        'Cut length = travel - both fitting takeouts',
      ],
      related: ['Use /takeout to get fitting takeouts for your pipe size'],
    };
  }

  /**
   * Rolling offset. Rise and roll are the two offsets; run is the room
   * available along the pipe.
   */
  static rollingOffset(input: RollingOffsetInput): CalcResult {
    const { rise, run, roll, angle = 45 } = input;
    const trueOffset = Math.hypot(rise, roll);
    const { travel, advance, steps } = solveOffset(trueOffset, run, angle);
    return {
      value: travel,
      unit: 'inches (center-to-center)',
      formula: `travel = √(rise² + roll²) / sin(${angle}°)`,
      steps: [
        `True offset = √(${rise}² + ${roll}²) = ${trueOffset.toFixed(3)} in`,
        `Travel = ${trueOffset.toFixed(3)} / sin(${angle}°) = ${travel.toFixed(3)} in`,
        `Advance = ${trueOffset.toFixed(3)} / tan(${angle}°) = ${advance.toFixed(3)} in`,
        ...steps,
        'Cut length = travel - both fitting takeouts',
      ],
      related: ['For an offset in one plane, use /offset'],
    };
  }

  /** Center-to-end takeout for butt-weld fittings, from the ASME B16.9 table. */
  static takeout(input: TakeoutInput): CalcResult {
    const { diameter, fittingType } = input;
    const takeout = BUTT_WELD_TAKEOUTS[diameter.toString()]?.[fittingType];
    if (!takeout) {
      throw new Error(`No butt-weld takeout for ${diameter}" ${fittingType}. Check the manufacturer's sheet.`);
    }
    const label = { '90': 'long-radius 90', '45': '45', tee: 'straight tee', cap: 'cap (overall length)' }[fittingType];
    return {
      value: takeout,
      unit: fittingType === 'cap' ? 'inches (length)' : 'inches (center-to-end)',
      formula: `ASME B16.9 butt-weld ${label}, ${diameter}"`,
      steps: [
        ...(fittingType === 'cap' ? [] : [`Two of them: ${(takeout * 2).toFixed(3)} in`]),
        'Cut length = center-to-center - takeouts - weld gaps',
        'Butt-weld only. Threaded, socket-weld, grooved and short-radius fittings are different.',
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
      const takeoutMatch = q.match(/\btakeout(?:\s+for)?\s+(\d+(?:\.\d+)?)(?:\s*(?:in|inch|inches|"))?\s+(90|45|tee|cap)/);
      if (takeoutMatch) {
        const dia = parseFloat(takeoutMatch[1]);
        const type = takeoutMatch[2] as TakeoutInput['fittingType'];
        return { type: 'takeout', result: PipefitterMath.takeout({ diameter: dia, fittingType: type }) };
      }
      if (q.includes('takeout')) {
        return { type: 'error', error: 'Usage: /takeout <diameter> <90|45|tee|cap>' };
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
