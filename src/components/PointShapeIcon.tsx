import React from 'react'
import { getShapeSvgPath, type PointShape } from '../map/pointShapes'

interface PointShapeIconProps {
  shape: PointShape
  color: string
  size?: number
  strokeColor?: string
  className?: string
}

export const PointShapeIcon: React.FC<PointShapeIconProps> = ({
  shape,
  color,
  size = 14,
  strokeColor = 'rgba(255,255,255,0.75)',
  className,
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      className={className}
      aria-hidden="true"
    >
      {shape === 'circle' ? (
        <circle
          cx={10}
          cy={10}
          r={7}
          fill={color}
          stroke={strokeColor}
          strokeWidth={1.5}
        />
      ) : (
        <path
          d={getShapeSvgPath(10, 10, 7, shape)}
          fill={color}
          stroke={strokeColor}
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}
