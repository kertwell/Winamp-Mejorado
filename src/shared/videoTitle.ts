/** Título por defecto de la ventana de video (sin tema, o si el título recibido no sirve). */
export const DEFAULT_VIDEO_TITLE = 'Winap-Mejorado — Video'

/** Tope de caracteres del título (la barra de la ventana lo recorta igual). */
export const MAX_VIDEO_TITLE = 200

/**
 * Título de la ventana de video a partir del texto de la pista: sin caracteres de control ni
 * espacios sobrantes, recortado, y el título por defecto si no queda nada utilizable.
 */
export function videoWindowTitle(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_VIDEO_TITLE
  // Cualquier carácter de control o separador de línea/párrafo Unicode se vuelve un espacio.
  const clean = [...raw].map((c) => (/\p{Cc}|\p{Zl}|\p{Zp}/u.test(c) ? ' ' : c)).join('').replace(/\s+/g, ' ').trim()
  return clean === '' ? DEFAULT_VIDEO_TITLE : clean.slice(0, MAX_VIDEO_TITLE)
}
