// Profile pictures: an uploaded photo, or one of 24 cartoon avatars drawn here (no external images).
// Heads of department get a gold ring with a soft glow; everyone else a thin ring.

export const CARTOON_COUNT = 24

const BG = ['#3F3F46', '#2DBEB2', '#E08BE8', '#F6C177', '#7DD3FC', '#F87171', '#A3E635', '#A1A1AA']
const SKIN = ['#F7D7C4', '#EFC3A4', '#D9A27E', '#B97D55', '#8D5A3B', '#5E3A25']
const HAIR = ['#2B1B12', '#5B3A1E', '#A0602E', '#E3B04B', '#C7CBD6', '#B4462F']
const SHIRT = ['#3F3A6B', '#1F5F5B', '#6B2F5F', '#7A4A12', '#24496B', '#5B2B2B']

/** The design for cartoon n: a fixed mix of skin, hair, background, clothes and extras. */
function design(n: number) {
  const i = ((n % CARTOON_COUNT) + CARTOON_COUNT) % CARTOON_COUNT
  return {
    bg: BG[i % BG.length],
    skin: SKIN[(i * 5 + 1) % SKIN.length],
    hairColor: HAIR[(i * 7 + 2) % HAIR.length],
    hair: (i * 5) % 7, // 0 short · 1 long · 2 bun · 3 curly · 4 side part · 5 buzz · 6 ponytail
    shirt: SHIRT[(i * 3) % SHIRT.length],
    glasses: i % 5 === 1 || i % 7 === 4,
    earrings: i % 4 === 2,
    beard: i % 6 === 3,
  }
}

export function Cartoon({ n, size = 40, title }: { n: number; size?: number; title?: string }) {
  const d = design(n)
  const back = d.hair === 1 || d.hair === 6
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} className="block">
      <circle cx="32" cy="32" r="32" fill={d.bg} />
      <circle cx="20" cy="14" r="10" fill="#fff" opacity=".12" />
      {/* long hair falls behind the shoulders */}
      {back && <path d={d.hair === 1 ? 'M17 30c0-11 7-18 15-18s15 7 15 18v16H17z' : 'M42 22c6 4 8 12 5 22l-4-1c2-7 1-13-3-17z'} fill={d.hairColor} />}
      {/* shoulders */}
      <path d="M12 64c1-11 9-17 20-17s19 6 20 17z" fill={d.shirt} />
      <path d="M27 47h10v5c0 3-2 5-5 5s-5-2-5-5z" fill={d.skin} />
      {/* head */}
      <ellipse cx="18.5" cy="31" rx="2.6" ry="3.4" fill={d.skin} />
      <ellipse cx="45.5" cy="31" rx="2.6" ry="3.4" fill={d.skin} />
      <ellipse cx="32" cy="30" rx="13.5" ry="15" fill={d.skin} />
      {d.earrings && <><circle cx="18.5" cy="35.5" r="1.4" fill="#F6C177" /><circle cx="45.5" cy="35.5" r="1.4" fill="#F6C177" /></>}
      {/* hair on top */}
      {d.hair === 0 && <path d="M18.5 27c0-9 6-14 13.5-14s13.5 5 13.5 14c-3-4-7-6-13.5-6s-10.5 2-13.5 6z" fill={d.hairColor} />}
      {d.hair === 1 && <path d="M18 31c0-11 6-17 14-17s14 6 14 17c-2-6-6-10-14-10s-12 4-14 10z" fill={d.hairColor} />}
      {d.hair === 2 && <><circle cx="32" cy="12" r="5.5" fill={d.hairColor} /><path d="M18.5 28c0-9 6-14 13.5-14s13.5 5 13.5 14c-4-5-8-7-13.5-7s-9.5 2-13.5 7z" fill={d.hairColor} /></>}
      {d.hair === 3 && <path d="M17 29c-2-4 0-9 4-10 0-4 5-7 9-5 3-3 9-2 10 2 5 0 8 5 6 9 2 2 1 5-1 6-1-5-5-9-13-9s-12 4-13 9c-2-1-3-1-2-2z" fill={d.hairColor} />}
      {d.hair === 4 && <path d="M18.5 28c0-9 6-14 13.5-14s13.5 5 13.5 14c-2-3-4-5-7-6-6 3-13 3-20 6z" fill={d.hairColor} />}
      {d.hair === 5 && <path d="M19 25c1-7 6-11 13-11s12 4 13 11c-3-3-8-4-13-4s-10 1-13 4z" fill={d.hairColor} opacity=".85" />}
      {d.hair === 6 && <path d="M18.5 28c0-9 6-14 13.5-14s13.5 5 13.5 14c-3-5-7-7-13.5-7s-10.5 2-13.5 7z" fill={d.hairColor} />}
      {d.beard && <path d="M20 33c1 8 6 12 12 12s11-4 12-12c-2 3-5 4-6 3-2 2-4 2-6 2s-4 0-6-2c-1 1-4 0-6-3z" fill={d.hairColor} />}
      {/* face */}
      <path d="M25 26.5h4M35 26.5h4" stroke="#2B1B12" strokeWidth="1.3" strokeLinecap="round" opacity=".7" />
      <circle cx="27" cy="30.5" r="1.6" fill="#1D1D24" />
      <circle cx="37" cy="30.5" r="1.6" fill="#1D1D24" />
      <circle cx="24.5" cy="35" r="2.2" fill="#F08A8A" opacity=".35" />
      <circle cx="39.5" cy="35" r="2.2" fill="#F08A8A" opacity=".35" />
      <path d={d.beard ? 'M28.5 38.5c2 1.5 5 1.5 7 0' : 'M27.5 37.5c2.5 2.8 6.5 2.8 9 0'} stroke="#7A2E2E" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      {d.glasses && <g fill="none" stroke="#1D1D24" strokeWidth="1.3"><circle cx="27" cy="30.5" r="4" /><circle cx="37" cy="30.5" r="4" /><path d="M31 30.5h2" /></g>}
    </svg>
  )
}

/** Stable number from a string (picks a cartoon for people who haven't chosen one). */
export function seedOf(s: string) {
  let h = 7
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return h % CARTOON_COUNT
}

/** A person's picture. avatar = "cartoon:N" | "photo:VERSION" | null (→ a cartoon from their id).
 *  head = head of department → gold glowing ring. photoUrl overrides where photos are served. */
export function UserAvatar({ id, name, avatar, head, size = 36, photoUrl, className = '' }: {
  id?: string | null; name: string; avatar?: string | null; head?: boolean | number | null; size?: number; photoUrl?: string; className?: string
}) {
  const isHead = !!head
  const pad = isHead ? Math.max(2, Math.round(size * 0.07)) : 0
  const inner = size - pad * 2
  let pic
  if (avatar?.startsWith('photo:') && id) {
    pic = <img src={photoUrl ?? `/api/avatars/${id}?v=${avatar.slice(6)}`} alt="" width={inner} height={inner} className="block rounded-full object-cover" style={{ width: inner, height: inner }} />
  } else {
    const n = avatar?.startsWith('cartoon:') ? parseInt(avatar.slice(8), 10) : seedOf(id ?? name)
    pic = <Cartoon n={Number.isFinite(n) ? n : 0} size={inner} />
  }
  return (
    <span title={isHead ? `${name} · Head of department` : name}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${isHead ? 'co-head-ring' : 'ring-1 ring-line'} ${className}`}
      style={{ width: size, height: size, padding: pad }}>
      <span className="block overflow-hidden rounded-full" style={{ width: inner, height: inner }}>{pic}</span>
      {isHead && size >= 30 && (
        <span aria-hidden className="absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full border-2 border-surface bg-[#F6C177] text-[#5B3A00]" style={{ width: Math.max(12, size * 0.32), height: Math.max(12, size * 0.32) }}>
          <svg viewBox="0 0 24 24" width="70%" height="70%" fill="currentColor"><path d="M3 18 5 7l5 5 2-7 2 7 5-5 2 11z" /></svg>
        </span>
      )}
    </span>
  )
}
