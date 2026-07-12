import { useRef, type MouseEvent, type PointerEvent } from 'react'

export function useBackdropClose(onClose: () => void) {
  const pointerDownOnBackdrop = useRef(false)

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      pointerDownOnBackdrop.current = event.target === event.currentTarget
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (pointerDownOnBackdrop.current && event.target === event.currentTarget) {
        onClose()
      }
      pointerDownOnBackdrop.current = false
    },
  }
}
