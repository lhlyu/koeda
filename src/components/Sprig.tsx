// Fine veins follow the central rib of each leaf.
function Leaf({
  x,
  y,
  angle,
  size,
  color,
  flip = 1,
}: {
  x: number
  y: number
  angle: number
  size: number
  color: string
  flip?: number
}) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${size} ${flip * size})`}>
      <path fill={color} d="M0 0C4 -14 21 -17 45 -6C36 -4 25 6 13 6Q6 6 0 0Z" />
      <path fill="#fff" opacity=".19" d="M0 0C4 -14 21 -17 45 -6Q18 -10 0 0Z" />
      <path
        stroke="#f6f8e9"
        opacity=".72"
        strokeWidth=".8"
        fill="none"
        d="M-1 1Q18 -9 39 -6M10 -3L15 -10M17 -5L23 -11M12 -4L20 2M22 -6L29 -2"
      />
    </g>
  )
}

export function Sprig() {
  return (
    <svg className="sprig" viewBox="0 0 210 108" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeLinecap="round">
        <path strokeWidth="1.8" d="M15 107Q51 82 93 76T168 37" />
        <path
          strokeWidth="1.35"
          d="M75 79Q95 70 104 39M116 70Q145 60 166 71M135 62Q150 51 148 31M54 87Q65 80 65 67"
        />
        <path d="M98 58L85 42M149 55L176 48M82 78Q96 75 113 87" />
      </g>
      <Leaf x={65} y={70} angle={-127} size={0.87} color="#8aad7c" />
      <Leaf x={87} y={45} angle={-134} size={0.69} color="#a3b98a" />
      <Leaf x={103} y={42} angle={-61} size={0.98} color="#618d64" flip={-1} />
      <Leaf x={95} y={64} angle={-25} size={0.84} color="#91b475" />
      <Leaf x={148} y={35} angle={-97} size={0.75} color="#95b685" />
      <Leaf x={164} y={42} angle={-37} size={1.05} color="#4b825d" />
      <Leaf x={172} y={49} angle={-9} size={0.82} color="#9cb980" flip={-1} />
      <Leaf x={159} y={68} angle={30} size={0.96} color="#70996a" />
      <Leaf x={135} y={66} angle={56} size={0.75} color="#a8bf8c" flip={-1} />
      <Leaf x={110} y={85} angle={18} size={0.75} color="#598c62" />
      <Leaf x={66} y={83} angle={28} size={0.91} color="#79a576" flip={-1} />
    </svg>
  )
}
