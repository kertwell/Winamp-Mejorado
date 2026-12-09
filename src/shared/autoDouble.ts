/** Ancho de la ventana principal / ecualizador de Webamp en tamaño normal (px). */
export const BASE_WINDOW_WIDTH = 275

/**
 * ¿Conviene el tamaño doble? Cuando la lista es al menos tan ancha como las ventanas principal y
 * ecualizador en tamaño doble (550 px), esas dos pasan a doble para casi igualar el ancho y no
 * dejar un hueco negro a su derecha. Lista oculta (ancho 0) o más angosta: tamaño normal.
 */
export function wantDoubled(playlistWidth: number): boolean {
  return Number.isFinite(playlistWidth) && playlistWidth >= BASE_WINDOW_WIDTH * 2
}
