import { useEffect, useMemo, useRef, useState } from 'react'
import { geoCentroid, geoCircle, geoContains, geoEqualEarth, geoGraticule10, geoPath } from 'd3-geo'
import { feature } from 'topojson-client'
import { getCountryCode } from 'countries-list'
import { numericToAlpha2 } from 'i18n-iso-countries'
import world from 'world-atlas/countries-110m.json'
import { Minus, Moon, Plus, RotateCcw, Sun } from 'lucide-react'
import { clockParts } from './lib/time'

const width = 1000
const height = 520
const minZoom = 1
const maxZoom = 5
const projection = geoEqualEarth().fitSize([width, height], { type: 'Sphere' })
const path = geoPath(projection)
const landPath = path(feature(world, world.objects.land)) ?? ''
const countryFeatures = feature(world, world.objects.countries).features
function countryCodeForFeature(id: string, name: string) {
  return numericToAlpha2(id) ?? (getCountryCode(name) || undefined)
}

function countrySelectionIdForFeature(id: string, name: string) {
  return countryCodeForFeature(id, name) ?? `map:${id || name}`
}

const countryPaths = countryFeatures.map((country) => {
  const id = String(country.id ?? '')
  const name = country.properties?.name ?? 'Unknown country'
  return {
    id,
    countryCode: countryCodeForFeature(id, name),
    selectionId: countrySelectionIdForFeature(id, name),
    name,
    path: path(country) ?? '',
  }
})
const countryCentroids = new Map(countryFeatures.map((country) => [
  countryCodeForFeature(String(country.id ?? ''), country.properties?.name ?? ''),
  geoCentroid(country),
]))
const continentLabels = [
  { name: 'NORTH AMERICA', coordinates: [-103, 45] as [number, number] },
  { name: 'SOUTH AMERICA', coordinates: [-60, -18] as [number, number] },
  { name: 'EUROPE', coordinates: [18, 52] as [number, number] },
  { name: 'AFRICA', coordinates: [20, 1] as [number, number] },
  { name: 'ASIA', coordinates: [94, 43] as [number, number] },
  { name: 'OCEANIA', coordinates: [138, -25] as [number, number] },
  { name: 'ANTARCTICA', coordinates: [0, -78] as [number, number] },
].flatMap(({ name, coordinates }) => {
  const point = projection(coordinates)
  return point ? [{ name, point }] : []
})
const graticulePath = path(geoGraticule10()) ?? ''
const spherePath = path({ type: 'Sphere' }) ?? ''

export interface MapLocation {
  latitude: number
  longitude: number
}

export interface MapClockMarker {
  city: string
  countryCode: string
  location?: MapLocation
  favorite: boolean
}

export function countrySelectionIdAtLocation(location: MapLocation) {
  const country = countryFeatures.find((feature) => geoContains(feature, [location.longitude, location.latitude]))
  return country ? countrySelectionIdForFeature(String(country.id ?? ''), country.properties?.name ?? 'Unknown country') : undefined
}

function normalizeLongitude(longitude: number) {
  return ((longitude + 540) % 360) - 180
}

function constrainZoom(scale: number, x: number, y: number) {
  return {
    scale,
    x: Math.max(width * (1 - scale), Math.min(0, x)),
    y: Math.max(height * (1 - scale), Math.min(0, y)),
  }
}

function keepLabelSizeTransform(x: number, y: number, scale: number) {
  const inverseScale = 1 / scale
  return `translate(${x} ${y}) scale(${inverseScale}) translate(${-x} ${-y})`
}

function zoomAround(current: { scale: number; x: number; y: number }, scale: number, x: number, y: number) {
  const nextScale = Math.max(minZoom, Math.min(maxZoom, scale))
  const ratio = nextScale / current.scale
  return constrainZoom(nextScale, x - (x - current.x) * ratio, y - (y - current.y) * ratio)
}

function getSubsolarPoint(date: Date) {
  const julianDate = date.getTime() / 86_400_000 + 2_440_587.5
  const days = julianDate - 2_451_545
  const centuries = days / 36_525
  const radians = Math.PI / 180
  const meanLongitude = ((280.46 + 0.9856474 * days) % 360) * radians
  const meanAnomaly = ((357.528 + 0.9856003 * days) % 360) * radians
  const eclipticLongitude = meanLongitude + (1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * radians
  const obliquity = (23.439 - 0.0000004 * days) * radians
  const rightAscension = Math.atan2(Math.cos(obliquity) * Math.sin(eclipticLongitude), Math.cos(eclipticLongitude)) / radians
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude)) / radians
  const siderealTime = (280.46061837 + 360.98564736629 * days + 0.000387933 * centuries ** 2 - centuries ** 3 / 38_710_000) % 360
  return { longitude: normalizeLongitude(rightAscension - siderealTime), latitude: declination }
}

interface DayNightMapProps {
  now: Date
  compact?: boolean
  interactive?: boolean
  showSeconds?: boolean
  location?: MapLocation | null
  clocks?: MapClockMarker[]
  selectedCountryId?: string
  hoveredCountryId?: string
  onSelectCountry?: (selectionId: string) => void
  onHoverCountry?: (selectionId: string | undefined) => void
}

export default function DayNightMap({
  now,
  compact = false,
  interactive = false,
  showSeconds = false,
  location,
  clocks = [],
  selectedCountryId,
  hoveredCountryId,
  onSelectCountry,
  onHoverCountry,
}: DayNightMapProps) {
  const [mapZoom, setMapZoom] = useState({ scale: 1, x: 0, y: 0 })
  const [isPanning, setIsPanning] = useState(false)
  const dragStart = useRef<{ pointerId: number; clientX: number; clientY: number; x: number; y: number; moved: boolean; selectionId?: string } | null>(null)
  const suppressClick = useRef(false)
  const mapSvgRef = useRef<SVGSVGElement>(null)
  const mapZoomRef = useRef(mapZoom)
  mapZoomRef.current = mapZoom
  const minute = Math.floor(now.getTime() / 60_000)
  const { nightPath, locationPoint, clockPoints } = useMemo(() => {
    const sun = getSubsolarPoint(new Date(minute * 60_000))
    const nightCircle = geoCircle()
      .center([normalizeLongitude(sun.longitude + 180), -sun.latitude])
      .radius(90)
      .precision(1)()
    const fallbackCounts = new Map<string, number>()
    const clockPoints = clocks.flatMap((clock) => {
      let coordinates: [number, number] | undefined = clock.location
        ? [clock.location.longitude, clock.location.latitude]
        : countryCentroids.get(clock.countryCode)
      if (!coordinates) return []
      if (!clock.location) {
        const index = fallbackCounts.get(clock.countryCode) ?? 0
        fallbackCounts.set(clock.countryCode, index + 1)
        if (index > 0) {
          const angle = index * 2.4
          coordinates = [
            coordinates[0] + Math.cos(angle) * 4,
            coordinates[1] + Math.sin(angle) * 3,
          ]
        }
      }
      const point = projection(coordinates)
      return point ? [{ city: clock.city, favorite: clock.favorite, point }] : []
    })
    return {
      nightPath: path(nightCircle) ?? '',
      locationPoint: location ? projection([location.longitude, location.latitude]) : null,
      clockPoints,
    }
  }, [clocks, location, minute])

  const zoomAt = (scale: number, x: number, y: number) => {
    setMapZoom((current) => zoomAround(current, scale, x, y))
  }

  useEffect(() => {
    const svg = mapSvgRef.current
    if (!interactive || !svg) return
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const bounds = svg.getBoundingClientRect()
      const x = (event.clientX - bounds.left) * width / bounds.width
      const y = (event.clientY - bounds.top) * height / bounds.height
      setMapZoom((current) => zoomAround(current, current.scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15), x, y))
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      suppressClick.current = false
      const selectionId = event.target instanceof Element
        ? event.target.closest<SVGPathElement>('[data-map-country-id]')?.dataset.mapCountryId
        : undefined
      dragStart.current = {
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        x: mapZoomRef.current.x,
        y: mapZoomRef.current.y,
        moved: false,
        selectionId,
      }
      svg.setPointerCapture(event.pointerId)
      setIsPanning(true)
    }
    const handlePointerMove = (event: PointerEvent) => {
      const start = dragStart.current
      if (!start || start.pointerId !== event.pointerId) return
      const bounds = svg.getBoundingClientRect()
      const deltaX = (event.clientX - start.clientX) * width / bounds.width
      const deltaY = (event.clientY - start.clientY) * height / bounds.height
      if (!start.moved && Math.hypot(deltaX, deltaY) > 3) start.moved = true
      if (!start.moved) return
      setMapZoom((current) => constrainZoom(current.scale, start.x + deltaX, start.y + deltaY))
    }
    const handlePointerEnd = (event: PointerEvent) => {
      const start = dragStart.current
      if (!start || start.pointerId !== event.pointerId) return
      suppressClick.current = true
      dragStart.current = null
      setIsPanning(false)
      if (svg.hasPointerCapture(event.pointerId)) {
        svg.releasePointerCapture(event.pointerId)
      }
      if (event.type === 'pointerup' && !start.moved) {
        onSelectCountry?.(start.selectionId ?? '')
      }
    }
    const handleClickCapture = (event: MouseEvent) => {
      if (!suppressClick.current || event.detail === 0) return
      event.preventDefault()
      event.stopPropagation()
      suppressClick.current = false
    }
    svg.addEventListener('wheel', handleWheel, { passive: false })
    svg.addEventListener('pointerdown', handlePointerDown)
    svg.addEventListener('pointermove', handlePointerMove)
    svg.addEventListener('pointerup', handlePointerEnd)
    svg.addEventListener('pointercancel', handlePointerEnd)
    svg.addEventListener('click', handleClickCapture, true)
    return () => {
      svg.removeEventListener('wheel', handleWheel)
      svg.removeEventListener('pointerdown', handlePointerDown)
      svg.removeEventListener('pointermove', handlePointerMove)
      svg.removeEventListener('pointerup', handlePointerEnd)
      svg.removeEventListener('pointercancel', handlePointerEnd)
      svg.removeEventListener('click', handleClickCapture, true)
    }
  }, [interactive])

  const zoomBy = (factor: number) => zoomAt(mapZoom.scale * factor, width / 2, height / 2)

  return (
    <div className={`daynight-map ${compact ? 'daynight-map-compact' : ''}${interactive ? ' daynight-map-interactive' : ''}`}>
      <svg
        className={isPanning ? 'map-is-panning' : undefined}
        ref={mapSvgRef}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-labelledby="daynight-map-title daynight-map-description"
      >
        <title id="daynight-map-title">Live day and night world map</title>
        <desc id="daynight-map-description">A world map with continent names and the night side shaded, updated for the current time. On the full map, use the mouse wheel or zoom controls to zoom and drag to pan.</desc>
        <defs>
          <linearGradient id="ocean-gradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#17374b" />
            <stop offset="100%" stopColor="#102335" />
          </linearGradient>
          <clipPath id="world-globe-clip"><path d={spherePath} /></clipPath>
        </defs>
        <g transform={interactive ? `translate(${mapZoom.x} ${mapZoom.y}) scale(${mapZoom.scale})` : undefined}>
        <path d={spherePath} fill="url(#ocean-gradient)" />
        <g clipPath="url(#world-globe-clip)">
          <path d={landPath} fill="#87c9a8" />
          <path d={nightPath} fill="#11192f" opacity=".82" />
          <path d={graticulePath} fill="none" stroke="#aac4ce" strokeOpacity=".2" strokeWidth=".55" />
          {countryPaths.map((country, index) => {
            const code = country.countryCode
            const active = country.selectionId === selectedCountryId || country.selectionId === hoveredCountryId
            return <path
              key={`${country.id}-${index}`}
              d={country.path}
              className={interactive ? `map-country ${active ? 'map-country-active' : ''}` : undefined}
              fill={active ? '#ffd47a66' : 'transparent'}
              stroke={active ? '#ffe09a' : '#264253'}
              strokeWidth={active ? '1.4' : '.55'}
              pointerEvents={interactive ? 'all' : undefined}
              role={interactive ? 'button' : undefined}
              tabIndex={interactive ? 0 : undefined}
              aria-label={interactive ? country.name : undefined}
              aria-pressed={interactive ? country.selectionId === selectedCountryId : undefined}
              data-map-country-code={code}
              data-map-country-id={country.selectionId}
              onMouseEnter={interactive ? () => onHoverCountry?.(country.selectionId) : undefined}
              onMouseLeave={interactive ? () => onHoverCountry?.(undefined) : undefined}
              onClick={interactive ? () => onSelectCountry?.(country.selectionId) : undefined}
              onKeyDown={interactive ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onSelectCountry?.(country.selectionId)
                }
              } : undefined}
            />
          })}
          <path d={nightPath} fill="none" stroke="#f4c078" strokeOpacity=".85" strokeWidth="1.5" pointerEvents="none" />
          {!compact && <g className="map-continent-labels" pointerEvents="none" aria-hidden="true">
            {continentLabels.map(({ name, point }) => <text key={name} x={point[0]} y={point[1]} transform={keepLabelSizeTransform(point[0], point[1], mapZoom.scale)}>{name}</text>)}
          </g>}
          {clockPoints.map(({ city, favorite, point }, index) => <g key={`${city}-${index}`} className={`map-clock-marker${favorite ? ' map-clock-marker-favorite' : ''}`} aria-label={`${favorite ? 'Favorite' : 'Country'} clock: ${city}`}>
            <circle cx={point[0]} cy={point[1]} r="3.5" />
            <text x={point[0] + 7} y={point[1] - 5} transform={keepLabelSizeTransform(point[0], point[1], mapZoom.scale)}>{city}</text>
            <title>{city} {favorite ? 'favorite' : 'country'} clock location</title>
          </g>)}
          {locationPoint && <g className="user-location-marker" aria-label="Your location">
            <circle cx={locationPoint[0]} cy={locationPoint[1]} r="13" className="location-marker-halo" />
            <circle cx={locationPoint[0]} cy={locationPoint[1]} r="5" className="location-marker-dot" />
            <text x={locationPoint[0] + 9} y={locationPoint[1] - 8} transform={keepLabelSizeTransform(locationPoint[0], locationPoint[1], mapZoom.scale)} className="location-marker-label">YOU</text>
          </g>}
        </g>
        <path d={spherePath} fill="none" stroke="#496274" strokeWidth="1.5" />
        </g>
      </svg>
      {interactive && <div className="map-zoom-controls" aria-label="Map zoom controls">
        <span>Zoom in, then drag to pan</span>
        <button type="button" aria-label="Zoom in" title="Zoom in" disabled={mapZoom.scale >= maxZoom} onClick={() => zoomBy(1.25)}><Plus size={15} /></button>
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={mapZoom.scale <= minZoom} onClick={() => zoomBy(1 / 1.25)}><Minus size={15} /></button>
        <span className="map-zoom-level">{Math.round(mapZoom.scale * 100)}%</span>
        <button type="button" aria-label="Reset map zoom" title="Reset map zoom" disabled={mapZoom.scale === minZoom && mapZoom.x === 0 && mapZoom.y === 0} onClick={() => setMapZoom({ scale: 1, x: 0, y: 0 })}><RotateCcw size={14} /></button>
      </div>}
      {!compact && <div className="map-legend">
        <span><Sun size={15} /> Daylight</span>
        <span><Moon size={14} /> Night</span>
        <span><i className="map-legend-marker map-legend-clock" /> Country clocks</span>
        <span><i className="map-legend-marker map-legend-favorite" /> Favorites</span>
        <span><i className="map-legend-marker map-legend-location" /> Your location</span>
        <span className="map-live-note">Sun position and day/night boundary follow map time</span>
      </div>}
      {interactive && <div className="solar-time-ruler" aria-label="Approximate solar time by longitude">
        <div className="solar-time-ruler-heading">
          <strong>Longitude time ruler</strong>
          <span>Approximate solar time at each longitude</span>
        </div>
        <div className="solar-time-ruler-track">
          {[-12, -8, -4, 0, 4, 8, 12].map((offset) => {
            const longitude = offset * 15
            const time = clockParts(new Date(now.getTime() + offset * 3_600_000), 'UTC', showSeconds)
            const longitudeLabel = longitude === 0
              ? '0°'
              : `${Math.abs(longitude)}°${longitude < 0 ? 'W' : 'E'}`
            return <div className="solar-time-ruler-tick" key={offset}>
              <span>{longitudeLabel}</span>
              <i />
              <small>UTC{offset >= 0 ? '+' : ''}{offset}</small>
              <strong>{time.time}<em>{time.period}</em></strong>
            </div>
          })}
        </div>
      </div>}
    </div>
  )
}
