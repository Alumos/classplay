import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Copy text safely in plain HTTP LAN contexts where navigator.clipboard may be unavailable
 * (e.g. Chrome 109 opening http://192.168.x.x:8080).
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to legacy textarea copy.
    }
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.left = '-9999px'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(el)
    return ok
  } catch {
    return false
  }
}

export function formatScore(score: number, unit: string): string {
  if (unit === 'ms') {
    return `${Math.round(score)} ms`
  }
  if (unit === '胜') {
    return `${Math.round(score)} 胜`
  }
  return `${Math.round(score).toLocaleString()} ${unit}`
}
