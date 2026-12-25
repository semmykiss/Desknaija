/**
 * Pleasant looping ringtone built with the Web Audio API (no audio asset needed).
 * Returns a cleanup function that stops the loop and releases the audio context.
 * Best-effort: silently returns a no-op when Web Audio is unavailable/blocked.
 */
export function startRingtone(): () => void {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return () => {};

    const ctx = new Ctx();
    void ctx.resume?.().catch(() => {});

    const master = ctx.createGain();
    master.gain.value = 0.22;
    master.connect(ctx.destination);

    let stopped = false;
    let loopTimer: ReturnType<typeof setTimeout> | null = null;
    let activeSources: OscillatorNode[] = [];

    const note = (
      freq: number,
      start: number,
      duration: number,
      peak: number,
    ) => {
      try {
        const osc = ctx.createOscillator();
        const harmonic = ctx.createOscillator();
        const gain = ctx.createGain();
        const harmonicGain = ctx.createGain();

        osc.type = "sine";
        osc.frequency.value = freq;
        harmonic.type = "triangle";
        harmonic.frequency.value = freq * 2;
        harmonicGain.gain.value = 0.14;

        osc.connect(gain);
        harmonic.connect(harmonicGain);
        harmonicGain.connect(gain);
        gain.connect(master);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

        osc.start(start);
        harmonic.start(start);
        osc.stop(start + duration + 0.05);
        harmonic.stop(start + duration + 0.05);
        activeSources.push(osc, harmonic);
      } catch {
        /* ignore scheduling errors */
      }
    };

    // Warm ascending chime (C5 - E5 - G5 - C6), played as a double "ring".
    const phrase = (base: number) => {
      const melody = [523.25, 659.25, 783.99, 1046.5];
      melody.forEach((freq, index) => {
        const last = index === melody.length - 1;
        note(freq, base + index * 0.16, last ? 0.75 : 0.42, last ? 1 : 0.85);
      });
    };

    const schedule = () => {
      if (stopped) return;
      activeSources = [];
      const now = ctx.currentTime + 0.02;
      phrase(now);
      phrase(now + 0.95);
      // Pause ~1.6s after the double ring, then repeat until the call stops.
      loopTimer = setTimeout(schedule, 3600);
    };
    schedule();

    return () => {
      stopped = true;
      if (loopTimer) clearTimeout(loopTimer);
      for (const source of activeSources) {
        try {
          source.stop();
        } catch {
          /* already stopped */
        }
      }
      activeSources = [];
      try {
        master.disconnect();
      } catch {
        /* ignore */
      }
      try {
        void ctx.close();
      } catch {
        /* ignore */
      }
    };
  } catch {
    return () => {};
  }
}
