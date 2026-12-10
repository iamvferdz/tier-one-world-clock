import { countries, languages, type TCountryCode, type TCurrencyCode } from 'countries-list'
import { currencies } from 'countries-list/currencies'
import countryAbbreviations from 'country-json/src/country-by-abbreviation.json'
import countryPopulations from 'country-json/src/country-by-population.json'
import countryAreas from 'country-json/src/country-by-surface-area.json'

export interface CountryInfo {
  name: string
  capital?: string
  population?: number
  area?: number
  currencies: string[]
  languages: string[]
  callingCodes: string[]
}

const sourceCountryByCode = new Map<string, string>(
  countryAbbreviations.map(({ abbreviation, country }) => [abbreviation, country]),
)
const populationByCountry = new Map(
  countryPopulations.map(({ country, population }) => [normalizeName(country), population]),
)
const areaByCountry = new Map(
  countryAreas.map(({ country, area }) => [normalizeName(country), area]),
)
const settlementCurrencyCodes = new Set<TCurrencyCode>(['USN', 'USS'])

function normalizeName(name: string) {
  return name.toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '')
}

function isCountryCode(value: string): value is TCountryCode {
  return Object.prototype.hasOwnProperty.call(countries, value)
}

function findCountryNumber(data: Map<string, number>, names: string[]) {
  for (const name of names) {
    const value = data.get(normalizeName(name))
    if (value !== undefined) return value
  }
}

export function getCountryInfo(countryCode: string): CountryInfo | undefined {
  if (!isCountryCode(countryCode)) return undefined

  const country = countries[countryCode]
  const sourceName = sourceCountryByCode.get(countryCode)
  const sourceNames = sourceName ? [country.name, sourceName] : [country.name]
  const activeCurrencyCodes = country.currency.filter((code) => !currencies[code].withdrawn && !settlementCurrencyCodes.has(code))
  const currencyCodes = activeCurrencyCodes.length ? activeCurrencyCodes : country.currency

  return {
    name: country.name,
    capital: country.capital.trim() || undefined,
    population: findCountryNumber(populationByCountry, sourceNames),
    area: findCountryNumber(areaByCountry, sourceNames),
    currencies: currencyCodes.map((code) => `${currencies[code].name} (${code})`),
    languages: country.languages.map((code) => languages[code].name),
    callingCodes: country.phone.map((code) => `+${code}`),
  }
}
