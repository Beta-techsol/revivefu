'use client'

import * as React from 'react'
import {
  ThemeProvider as NextThemesProvider,
  type ThemeProviderProps,
} from 'next-themes'

type AppThemeProviderProps = Omit<ThemeProviderProps, 'children'> & {
  children?: React.ReactNode
}

export function ThemeProvider({ children, ...props }: AppThemeProviderProps) {
  return React.createElement(
    NextThemesProvider,
    props as ThemeProviderProps,
    children
  )
}
