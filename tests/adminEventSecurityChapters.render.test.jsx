import { useEffect } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminEventSecurityChapters from '../src/components/admin/AdminEventSecurityChapters.jsx'

afterEach(cleanup)

function Probe({ name, onMount, onUnmount }) {
  useEffect(() => {
    onMount?.(name)
    return () => onUnmount?.(name)
  }, [name, onMount, onUnmount])
  return <p>{`contenido ${name}`}</p>
}

function build({ onMount, onUnmount } = {}) {
  return [
    {
      id: 'prepare',
      label: 'Preparar',
      hint: 'Zonas y equipo',
      keepAlive: true,
      content: <Probe name="prepare" onMount={onMount} onUnmount={onUnmount} />,
    },
    {
      id: 'live',
      label: 'En vivo',
      content: <Probe name="live" onMount={onMount} onUnmount={onUnmount} />,
    },
    {
      id: 'docs',
      label: 'Documentos',
      content: <Probe name="docs" onMount={onMount} onUnmount={onUnmount} />,
    },
  ]
}

describe('AdminEventSecurityChapters', () => {
  it('muestra un capítulo por vez, empezando por el primero', () => {
    render(<AdminEventSecurityChapters ariaLabel="Secciones" chapters={build()} />)

    expect(screen.getByRole('tablist', { name: 'Secciones' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /Preparar/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('contenido prepare')).toBeTruthy()
    expect(screen.queryByText('contenido live')).toBeNull()
  })

  it('al cambiar desmonta el capítulo salvo los que conservan estado', () => {
    const onUnmount = vi.fn()
    render(<AdminEventSecurityChapters ariaLabel="Secciones" chapters={build({ onUnmount })} />)

    fireEvent.click(screen.getByRole('tab', { name: /En vivo/ }))
    expect(screen.getByText('contenido live')).toBeTruthy()
    // Preparar sigue montado, solo oculto: conserva formularios y lo cargado.
    expect(screen.getByText('contenido prepare').closest('[role="tabpanel"]').hidden).toBe(true)
    expect(onUnmount).not.toHaveBeenCalledWith('prepare')

    fireEvent.click(screen.getByRole('tab', { name: /Documentos/ }))
    // La consola en vivo no sigue consultando oculta.
    expect(screen.queryByText('contenido live')).toBeNull()
    expect(onUnmount).toHaveBeenCalledWith('live')
  })

  it('se navega con flechas, Inicio y Fin', () => {
    render(<AdminEventSecurityChapters ariaLabel="Secciones" chapters={build()} />)
    const first = screen.getByRole('tab', { name: /Preparar/ })

    fireEvent.keyDown(first, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: /En vivo/ }).getAttribute('aria-selected')).toBe('true')

    fireEvent.keyDown(screen.getByRole('tab', { name: /En vivo/ }), { key: 'End' })
    expect(screen.getByRole('tab', { name: /Documentos/ }).getAttribute('aria-selected')).toBe(
      'true',
    )

    fireEvent.keyDown(screen.getByRole('tab', { name: /Documentos/ }), { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: /Preparar/ }).getAttribute('aria-selected')).toBe('true')
  })

  it('con un solo capítulo muestra el contenido sin pestañas', () => {
    render(<AdminEventSecurityChapters ariaLabel="Secciones" chapters={build().slice(1, 2)} />)

    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByText('contenido live')).toBeTruthy()
  })
})
