import * as React from 'react'

const base = {
  width: 16,
  height: 16,
  viewBox: '0 0 20 20',
  fill: 'none',
  'aria-hidden': true,
} as const

export function SplitIcon() {
  return (
    <svg {...base}>
      <rect x="3" y="4" width="14" height="12" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10 4v12" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

export function SidebarIcon() {
  return (
    <svg {...base}>
      <rect x="3" y="4" width="14" height="12" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M13 4v12" stroke="currentColor" strokeWidth="1.6" />
      <path d="M13.5 4.5h1.5a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-1.5z" fill="currentColor" opacity=".28" />
    </svg>
  )
}

export function PinIcon() {
  return (
    <svg {...base}>
      <path
        d="M7 3h6l-1 4 3 3v2H5v-2l3-3-1-4zM10 12v5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function FloatIcon() {
  return (
    <svg {...base}>
      <rect x="3" y="7" width="10" height="9" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M7 7V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-2"
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  )
}
