interface BrandLogoProps {
  className?: string;
}

export function BrandLogo({ className = 'h-6 w-auto' }: BrandLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="8 12 282 68"
      role="img"
      aria-label="LookEng Up"
      className={className}
    >
      <text
        x="10"
        y="62"
        fontFamily="'Segoe UI',system-ui,sans-serif"
        fontWeight="800"
        fontSize="54"
        letterSpacing="-1"
        fill="#1E5245"
      >
        LookEng
      </text>
      <text
        x="240"
        y="53"
        fontFamily="'Segoe UI',system-ui,sans-serif"
        fontWeight="900"
        fontSize="37"
        fill="#5FB896"
        transform="rotate(-10 240 53)"
      >
        Up
      </text>
      <line
        x1="238"
        y1="70"
        x2="283"
        y2="56"
        stroke="#5FB896"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.5"
      />
    </svg>
  );
}
