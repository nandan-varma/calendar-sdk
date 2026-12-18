/** Small, namespace-agnostic helpers for parsing WebDAV multistatus XML and building requests. */

/** Properties extracted from one WebDAV `response` element. */
export interface DavProps {
  displayName?: string;
  description?: string;
  timeZone?: string;
  color?: string;
  etag?: string;
  calendarData?: string;
}

/** One parsed entry from a DAV multistatus response. */
export interface DavResponse {
  href: string;
  isCalendar: boolean;
  props: DavProps;
}

/** Decodes the XML entities commonly found in WebDAV responses. */
export function unescapeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Escapes text for inclusion in an XML element or attribute. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, '');
}

function extractElements(xml: string, localName: string): string[] {
  const pattern = new RegExp(
    `<(?:[\\w.-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${localName}>`,
    'gi'
  );
  const matches: string[] = [];
  for (const match of xml.matchAll(pattern)) {
    if (match[1] !== undefined) matches.push(match[1]);
  }
  return matches;
}

function firstText(xml: string, localName: string): string | undefined {
  const inner = extractElements(xml, localName)[0];
  if (inner === undefined) return undefined;
  const text = unescapeXml(stripTags(inner)).trim();
  return text.length > 0 ? text : undefined;
}

const CALENDAR_TYPE = /<(?:[\w.-]+:)?calendar(?:\s[^>]*)?\/?>/i;

/** Parses a DAV multistatus response into its href/property entries. */
export function parseMultistatus(xml: string): DavResponse[] {
  const responses: DavResponse[] = [];
  const responsePattern =
    /<(?:[\w.-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?response>/gi;
  for (const match of xml.matchAll(responsePattern)) {
    const block = match[1] ?? '';
    const href = firstText(block, 'href');
    if (!href) continue;
    const propsXml = extractElements(block, 'prop').join('\n');
    const resourceTypeXml = extractElements(propsXml, 'resourcetype').join('\n');
    const calendarDataRaw = extractElements(propsXml, 'calendar-data')[0];
    const props: DavProps = {};
    const displayName = firstText(propsXml, 'displayname');
    if (displayName !== undefined) props.displayName = displayName;
    const description = firstText(propsXml, 'calendar-description');
    if (description !== undefined) props.description = description;
    const timeZone = extractElements(propsXml, 'calendar-timezone')[0];
    if (timeZone !== undefined) {
      const text = unescapeXml(stripTags(timeZone));
      if (text.trim().length > 0) props.timeZone = text;
    }
    const color = firstText(propsXml, 'calendar-color');
    if (color !== undefined) props.color = color;
    const etag = firstText(propsXml, 'getetag');
    if (etag !== undefined) props.etag = etag;
    if (calendarDataRaw !== undefined) {
      props.calendarData = unescapeXml(calendarDataRaw);
    }
    responses.push({
      href,
      isCalendar: CALENDAR_TYPE.test(resourceTypeXml),
      props,
    });
  }
  return responses;
}

/** Resolves a DAV href against a base URL, returning an absolute URL when possible. */
export function resolveHref(href: string, baseUrl: string): string {
  try {
    return new URL(href, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
  } catch {
    return href;
  }
}
