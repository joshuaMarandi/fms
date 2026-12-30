/**
 * Rubber-stamp seal for a request document: APPROVED (green), SUBMITTED (charcoal) or REJECTED (red).
 * Drawn as vector art so it stays sharp when printed or saved as PDF: an outer double ring with
 * "Fleet management" along the top and "Official record" along the bottom, stars at the sides, and the
 * status on an angled banner across the middle. The record type runs along the top and the date along the bottom.
 */
const TONES = {
  approved: { color: "#0f7a3c", word: "APPROVED" },
  submitted: { color: "#3a3d3c", word: "SUBMITTED" },
  rejected: { color: "#c0141c", word: "REJECTED" },
} as const;

export type SealStatus = keyof typeof TONES;

/** The record type along the top of the seal; the date goes along the bottom. */
const SEAL_TITLES: Record<string, string> = {
  vehicle_requests: "Vehicle request",
  fuel_requests: "Fuel request",
  leave_requests: "Leave request",
  maintenance_invoices: "Maintenance invoice",
  outstation_requests: "Outstation request",
  petty_cash_requests: "Petty cash request",
  petty_cash_transactions: "Petty cash",
  timesheets: "Timesheet",
  tyre_requests: "Tyre request",
  wash_requests: "Car wash request",
};

export function sealFor(status: string): SealStatus | null {
  if (status === "approved" || status === "completed") return "approved";
  if (status === "rejected") return "rejected";
  if (status === "submitted") return "submitted";
  return null;
}

function Star({ cx, cy, r, color }: { cx: number; cy: number; r: number; color: string }) {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    return `${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`;
  }).join(" ");
  return <polygon points={pts} fill={color} />;
}

export function StatusSeal({ status, date, table, className }: { status: SealStatus; date?: string | null; /** The record's table: names the record type along the top. */ table?: string; className?: string }) {
  const { color, word } = TONES[status];
  const top = (table ? SEAL_TITLES[table] : undefined) ?? "Fleet management";
  const bottom = date || "Official record";
  // Long texts get a smaller font so they fit their half of the ring.
  const arcSize = (text: string) => (text.length > 20 ? 9.5 : text.length > 16 ? 10.5 : 11.5);
  const id = `seal-${status}`;
  // Long words get a smaller banner font so they fit.
  const wordSize = word.length > 8 ? 21 : 23;
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label={word} className={className} style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
      <defs>
        {/* Top text runs clockwise (letters face out); bottom text runs anticlockwise so it reads upright. */}
        <path id={`${id}-top`} d="M 31,100 A 69,69 0 0 1 169,100" />
        <path id={`${id}-bottom`} d="M 21,100 A 79,79 0 0 0 179,100" />
        {/* Worn ink: small gaps scattered over the stamp. */}
        <filter id={`${id}-worn`} x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="2" seed="7" result="noise" />
          <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -5 3.9" result="mask" />
          <feComposite in="SourceGraphic" in2="mask" operator="in" />
        </filter>
      </defs>
      <g filter={`url(#${id}-worn)`}>
        <circle cx="100" cy="100" r="95" fill="none" stroke={color} strokeWidth="5" />
        <circle cx="100" cy="100" r="87" fill="none" stroke={color} strokeWidth="1.6" />
        <circle cx="100" cy="100" r="55" fill="none" stroke={color} strokeWidth="1.6" />
        <circle cx="100" cy="100" r="50" fill="none" stroke={color} strokeWidth="1" />
        <text fill={color} fontFamily="Arial Black, Arial, Helvetica, sans-serif" fontWeight="900" fontSize={arcSize(top)} letterSpacing="0.8">
          <textPath href={`#${id}-top`} startOffset="50%" textAnchor="middle">
            {top.toUpperCase()}
          </textPath>
        </text>
        <text fill={color} fontFamily="Arial Black, Arial, Helvetica, sans-serif" fontWeight="900" fontSize={arcSize(bottom)} letterSpacing="1.2">
          <textPath href={`#${id}-bottom`} startOffset="50%" textAnchor="middle">
            {bottom.toUpperCase()}
          </textPath>
        </text>
        <Star cx={19} cy={100} r={6} color={color} />
        <Star cx={181} cy={100} r={6} color={color} />
        <Star cx={84} cy={66} r={4.5} color={color} />
        <Star cx={100} cy={61} r={5.5} color={color} />
        <Star cx={116} cy={66} r={4.5} color={color} />
        <g transform="rotate(-14 100 100)">
          <rect x="16" y="84" width="168" height="34" rx="5" fill={color} />
          <rect x="20" y="88" width="160" height="26" rx="3" fill="none" stroke="#ffffff" strokeWidth="1.3" />
          <text x="100" y="108.5" textAnchor="middle" fill="#ffffff" fontFamily="Arial Black, Arial, Helvetica, sans-serif" fontWeight="900" fontSize={wordSize} letterSpacing="1.5">
            {word}
          </text>
        </g>
      </g>
    </svg>
  );
}
