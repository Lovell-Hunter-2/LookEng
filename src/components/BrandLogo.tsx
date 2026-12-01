interface BrandLogoProps {
  className?: string;
}

export function BrandLogo({ className = 'h-6 w-auto' }: BrandLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="6 14 290 66"
      role="img"
      aria-label="LookEng Up"
      className={className}
    >
      <text
        x="10"
        y="62"
        fontFamily="'Segoe UI',system-ui,sans-serif"
        fontWeight="800"
        fontSize="52"
        letterSpacing="-1"
        fill="#1E5245"
      >
        LookEng
      </text>
      <text
        x="234"
        y="54"
        fontFamily="'Segoe UI',system-ui,sans-serif"
        fontWeight="900"
        fontSize="34"
        fill="#5FB896"
        transform="rotate(-10 234 54)"
      >
        Up
      </text>
      <line
        x1="232"
        y1="70"
        x2="274"
        y2="57"
        stroke="#5FB896"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.5"
      />
    </svg>
  );
}
