// Cursor24Filled from xicons.org (@vicons/fluent, Microsoft Fluent UI System Icons)
// paired with a multiplayer-style MOVO Agent pill badge so users immediately
// distinguish autonomous Agent actions from their own OS mouse cursor.
export const AGENT_CURSOR_HOTSPOT = { x: 4, y: 4 } as const

export const AGENT_CURSOR_SVG = [
  '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">',
  '<defs><linearGradient id="movoCursorGrad" x1="3" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">',
  '<stop offset="0%" stop-color="#3b82f6"/><stop offset="55%" stop-color="#2563eb"/><stop offset="100%" stop-color="#4f46e5"/>',
  '</linearGradient></defs>',
  '<path d="M5.19 3.12C4.54 2.47 3.5 2.93 3.5 3.84V20.16C3.5 21.08 4.54 21.53 5.19 20.88L9.5 16.57H18.16C19.07 16.57 19.53 15.53 18.88 14.88L5.19 3.12Z"',
  ' fill="url(#movoCursorGrad)" stroke="#ffffff" stroke-width="1.7" stroke-linejoin="round"/>',
  '</svg>',
].join('')

export const AGENT_CURSOR_BADGE_CSS = [
  '.badge{position:absolute;left:21px;top:21px;display:inline-flex;align-items:center;gap:5px;padding:3px 8px 3px 6px;',
  'border-radius:999px;background:linear-gradient(135deg,#2563eb,#4f46e5);color:#ffffff;',
  'border:1.5px solid rgba(255,255,255,.95);box-shadow:0 3px 10px rgba(37,99,235,.42),0 1px 2px rgba(15,23,42,.25);',
  'font:600 11px/1.1 system-ui,-apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:.04em;white-space:nowrap;}',
  '.dot{width:6px;height:6px;border-radius:50%;background:#93c5fd;box-shadow:0 0 0 2px rgba(147,197,253,.35);',
  'animation:movoAgentPulse 1.4s ease-in-out infinite;}',
  '@keyframes movoAgentPulse{0%,100%{transform:scale(.85);opacity:.75}50%{transform:scale(1.2);opacity:1}}',
].join('')

export const AGENT_CURSOR_MARKUP = `${AGENT_CURSOR_SVG}<span class="badge"><span class="dot"></span>MOVO</span>`
