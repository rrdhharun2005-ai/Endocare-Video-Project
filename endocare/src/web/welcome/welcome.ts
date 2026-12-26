// The four sample channels on the front page: one video, one clock, one cut that can be restored.
const length = 90;
const cutAt = 70;
const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** One heartbeat, for a phase from 0 to 1. */
function beat(phase: number) {
  const bump = (at: number, width: number, height: number) => height * Math.exp(-(((phase - at) / width) ** 2));
  return bump(0.2, 0.03, 0.14) - bump(0.31, 0.01, 0.16) + bump(0.34, 0.012, 1) - bump(0.37, 0.012, 0.28) + bump(0.58, 0.05, 0.26);
}

function drawVitals(canvas: HTMLCanvasElement, t: number) {
  const scale = Math.min(devicePixelRatio, 2);
  const width = Math.round(canvas.clientWidth * scale);
  const height = Math.round(canvas.clientHeight * scale);
  if (width === 0) return;
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  const c = canvas.getContext('2d')!;
  c.clearRect(0, 0, width, height);
  c.lineWidth = 1.6 * scale;
  c.lineJoin = 'round';
  const sweep = 5;
  const traces = [
    { colour: '#5fe0a0', y: 0.42, size: 0.27, wave: (s: number) => beat((s * 1.2) % 1) },
    { colour: '#7cc4f5', y: 0.74, size: 0.1, wave: (s: number) => { const p = (s * 1.2 + 0.5) % 1; return Math.sin(Math.PI * p ** 0.55) + 0.18 * Math.sin(4 * Math.PI * p); } },
  ];
  for (const { colour, y, size, wave } of traces) {
    c.strokeStyle = colour;
    c.beginPath();
    for (let x = 0; x <= width; x += scale) {
      const at = height * (y - size * wave(t + 10 + (x / width - 1) * sweep));
      if (x === 0) c.moveTo(x, at); else c.lineTo(x, at);
    }
    c.stroke();
  }
}

export function startWelcome() {
  const player = document.querySelector<HTMLElement>('.player')!;
  const part = <T extends Element>(selector: string) => player.querySelector<T>(selector)!;
  const video = part<HTMLVideoElement>('video');
  const canvas = part<HTMLCanvasElement>('canvas');
  const head = part<HTMLElement>('.head');
  const range = part<HTMLInputElement>('input');
  const play = part<HTMLButtonElement>('.play');
  const clock = part<HTMLOutputElement>('.clock');
  const says = part<HTMLElement>('.says');
  const restore = part<HTMLButtonElement>('.restore');
  let wanted = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let onScreen = false;
  let away = false;
  let frame = 0;

  const isRestored = () => 'restored' in player.dataset;

  function draw() {
    const t = video.currentTime;
    head.style.left = `${(t / length) * 100}%`;
    if (document.activeElement !== range || !video.paused) range.value = String(t);
    range.setAttribute('aria-valuetext', time(t));
    clock.textContent = `${time(t)} / 1:30`;
    drawVitals(canvas, t);
  }

  function tick() {
    // Playback leaves out what is in the trash, as it does in the app
    if (!isRestored() && video.currentTime >= cutAt) video.currentTime = 0;
    draw();
    frame = requestAnimationFrame(tick);
  }

  function update() {
    play.textContent = wanted ? 'Pause' : 'Play';
    cancelAnimationFrame(frame);
    if (wanted && onScreen && !away) {
      video.play().catch(() => { wanted = false; update(); });
      frame = requestAnimationFrame(tick);
    } else {
      video.pause();
      draw();
    }
  }

  play.addEventListener('click', () => { wanted = !wanted; update(); });
  range.addEventListener('input', () => {
    wanted = false;
    video.currentTime = Number(range.value);
    update();
  });
  restore.addEventListener('click', () => {
    const restored = player.toggleAttribute('data-restored');
    says.textContent = restored ? 'The last 20 s are back. Nothing was lost.' : 'The scope went blank, so the last 20 s are in the trash.';
    restore.textContent = restored ? 'Move to trash' : 'Restore';
    if (restored) video.currentTime = cutAt - 2;
    draw();
  });
  video.addEventListener('ended', () => { video.currentTime = 0; update(); });
  video.addEventListener('seeked', draw);
  video.addEventListener('loadedmetadata', () => { if (video.currentTime === 0) video.currentTime = 20; }, { once: true });
  if (video.readyState > 0) video.currentTime = 20;
  new ResizeObserver(draw).observe(canvas);
  new IntersectionObserver(([entry]) => { onScreen = entry?.isIntersecting ?? false; update(); }).observe(player);

  return {
    pause: () => { away = true; update(); },
    resume: () => { away = false; update(); },
  };
}
