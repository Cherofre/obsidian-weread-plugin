/** Pure reading-wall data rules shared by the panel and the PNG renderer (no DOM access). */
import type { BookshelfProgress, ReadingStatsResponse } from './models';

export const READING_WALL_TEMPLATES = [
	{ id: 'calendar', name: '书架墙', description: '把读完的书按月份摆上书架' },
	{ id: 'footprint', name: '阅读足迹', description: '按月查看有阅读时长的书，跨月阅读会重复展示' },
	{ id: 'top10', name: '年度十本', description: '阅读时长最长的十本书' }
] as const;
export type ReadingWallTemplate = (typeof READING_WALL_TEMPLATES)[number]['id'];
export const READING_WALL_BACKGROUNDS = [
	{ id: 'light', name: '云白' },
	{ id: 'forest', name: '墨绿' },
	{ id: 'wine', name: '酒红' },
	{ id: 'custom', name: '自定义' }
] as const;
export type ReadingWallBackground = (typeof READING_WALL_BACKGROUNDS)[number]['id'];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** What the exported image shows. Stored in settings; the panel itself is unaffected. */
export interface ReadingWallShareOptions {
	showReadingTime: boolean;
	showSignature: boolean;
	showBrand: boolean;
	background: ReadingWallBackground;
	/** `#rrggbb`, used when `background` is `custom`. */
	customBackground: string;
	customText: string;
}
export const DEFAULT_READING_WALL_SHARE: ReadingWallShareOptions = {
	showReadingTime: true,
	showSignature: true,
	showBrand: true,
	background: 'forest',
	customBackground: '#f3f1ec',
	customText: '#2b2a27'
};
export function normalizeReadingWallShare(value: unknown): ReadingWallShareOptions {
	const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
	const flag = (key: 'showReadingTime' | 'showSignature' | 'showBrand'): boolean =>
		typeof raw[key] === 'boolean' ? raw[key] : DEFAULT_READING_WALL_SHARE[key];
	const color = (key: 'customBackground' | 'customText'): string =>
		typeof raw[key] === 'string' && HEX_COLOR.test(raw[key])
			? raw[key].toLowerCase()
			: DEFAULT_READING_WALL_SHARE[key];
	return {
		showReadingTime: flag('showReadingTime'),
		showSignature: flag('showSignature'),
		showBrand: flag('showBrand'),
		// Retired choices (模板默认、米白、雾蓝、墨黑) fall back to 墨绿.
		background: READING_WALL_BACKGROUNDS.some((entry) => entry.id === raw.background)
			? (raw.background as ReadingWallBackground)
			: DEFAULT_READING_WALL_SHARE.background,
		customBackground: color('customBackground'),
		customText: color('customText')
	};
}

export const DEFAULT_READING_WALL_TEMPLATE: ReadingWallTemplate = 'calendar';
export function resolveReadingWallTemplate(value: unknown): ReadingWallTemplate {
	return READING_WALL_TEMPLATES.some((template) => template.id === value)
		? (value as ReadingWallTemplate)
		: DEFAULT_READING_WALL_TEMPLATE;
}

export interface ReadingWallSource {
	bookId: string;
	title: string;
	author: string;
	cover?: string;
	category?: string;
	isArticle: boolean;
	remoteExists: boolean;
	finished?: boolean;
	/** Seconds. */
	lastReadTime?: number;
	progress: BookshelfProgress;
}

export interface ReadingWallBook {
	bookId: string;
	title: string;
	author: string;
	cover?: string;
	category?: string;
	/** 0-11, local month of the finish or recorded reading activity. */
	month: number;
	/** Finish time, or the month start for a footprint, in seconds. */
	time: number;
	/** Set only for monthly footprints. */
	finishedThisMonth?: boolean;
	/** Lifetime seconds for finished books, monthly seconds for footprints. */
	readingTime: number;
}

export interface ReadingWallSummary {
	count: number;
	readingTime: number;
	topCategory?: string;
	/** Indexed by calendar month, even when the display order is reversed. */
	monthStates?: FootprintState[];
}

const yearOf = (seconds: number): number => new Date(seconds * 1000).getFullYear();
const monthOf = (seconds: number): number => new Date(seconds * 1000).getMonth();
const positive = (value: unknown): number =>
	typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

function eligible(book: ReadingWallSource): boolean {
	return book.remoteExists && !book.isArticle;
}

const finishOf = (book: ReadingWallSource): number =>
	book.progress.state === 'loaded' ? positive(book.progress.finishedDate) : 0;

/**
 * Years offered in the selector, newest first; always includes the current year.
 * Known finish years are exact. Before progress loads, a finished book's last read
 * year is an upper bound of its finish year, so that year is offered too.
 */
export function readingWallYears(books: ReadingWallSource[], now = new Date()): number[] {
	const years = new Set<number>([now.getFullYear()]);
	for (const book of books) {
		if (!eligible(book) || book.finished === false) continue;
		const finish = finishOf(book);
		if (finish) years.add(yearOf(finish));
		else if (book.progress.finishedDate === undefined) {
			const last = positive(book.lastReadTime);
			if (last) years.add(yearOf(last));
		}
	}
	return [...years].sort((a, b) => b - a);
}

/**
 * Book ids hidden from the wall: the note-sync blacklist, applied in blacklist mode as
 * the bookshelf does. Whitelist mode only limits syncing and does not hide books here.
 */
export function readingWallExcludedIds(settings: {
	syncMode?: string;
	notesBlacklist?: string;
}): Set<string> {
	if (settings.syncMode !== 'blacklist' || !settings.notesBlacklist) return new Set();
	return new Set(
		settings.notesBlacklist
			.split(/[,\n，]/)
			.map((item) => item.trim())
			.filter(Boolean)
	);
}

/** A single year, or every year at once. */
export type ReadingWallYear = number | 'all';
export const ALL_YEARS = 'all';

/**
 * Books whose progress must load to decide membership in `year`: possibly finished
 * (shelf flag not false) and last read in that year or later, since a book cannot be
 * finished after it was last read.
 */
export function readingWallCandidates(books: ReadingWallSource[], year: ReadingWallYear): string[] {
	return books
		.filter((book) => {
			if (!eligible(book) || book.finished === false) return false;
			const last = positive(book.lastReadTime);
			return last > 0 && (year === ALL_YEARS || yearOf(last) >= year);
		})
		.map((book) => book.bookId);
}

/** Only books with a loaded finish timestamp in `year` (any year for 'all'), by finish time. */
export function readingWallBooks(books: ReadingWallSource[], year: ReadingWallYear): ReadingWallBook[] {
	const result: ReadingWallBook[] = [];
	for (const book of books) {
		if (!eligible(book)) continue;
		const finish = finishOf(book);
		if (!finish || (year !== ALL_YEARS && yearOf(finish) !== year)) continue;
		result.push({
			bookId: book.bookId,
			title: book.title,
			author: book.author,
			cover: book.cover,
			category: book.category,
			month: monthOf(finish),
			time: finish,
			readingTime: positive(book.progress.readingTime)
		});
	}
	return result.sort((a, b) => a.time - b.time || a.title.localeCompare(b.title, 'zh'));
}

export function readingWallSummary(books: ReadingWallBook[]): ReadingWallSummary {
	const categories = new Map<string, number>();
	let readingTime = 0;
	for (const book of books) {
		readingTime += book.readingTime;
		if (book.category) categories.set(book.category, (categories.get(book.category) ?? 0) + 1);
	}
	let topCategory: string | undefined;
	let best = 0;
	for (const [category, count] of categories) {
		if (count > best) {
			best = count;
			topCategory = category;
		}
	}
	return { count: books.length, readingTime, topCategory };
}

export function readingWallMonths(books: ReadingWallBook[]): ReadingWallBook[][] {
	const months = Array.from({ length: 12 }, (): ReadingWallBook[] => []);
	for (const book of books) months[book.month].push(book);
	return months;
}

/** Calendar time order: `asc` oldest first (January / earliest year), `desc` newest first. */
export type ReadingWallOrder = 'asc' | 'desc';
export const ORDER_LABELS: Record<ReadingWallOrder, string> = { asc: '正序', desc: '倒序' };

/** One shelf compartment of the calendar: a month of one year, or a whole year. */
export interface ReadingWallSection {
	label: string;
	books: ReadingWallBook[];
}

/**
 * Calendar sections: twelve months for a single year; for all years, every year
 * from the first to the last finish (gap years stay visible as empty shelves).
 */
export function readingWallSections(
	books: ReadingWallBook[],
	year: ReadingWallYear,
	order: ReadingWallOrder = 'asc'
): ReadingWallSection[] {
	const sections = buildSections(books, year);
	if (order === 'asc') return sections;
	// Newest first: later months/years lead, and each shelf lists its latest finish first.
	return sections.reverse().map((section) =>
		section.books[0]?.finishedThisMonth !== undefined
			? section
			: { ...section, books: [...section.books].reverse() }
	);
}

function buildSections(books: ReadingWallBook[], year: ReadingWallYear): ReadingWallSection[] {
	if (year !== ALL_YEARS)
		return readingWallMonths(books).map((list, month) => ({
			label: MONTH_LABELS[month],
			books: list
		}));
	if (!books.length) return [];
	const years = books.map((book) => yearOf(book.time));
	const first = Math.min(...years);
	const last = Math.max(...years);
	const sections: ReadingWallSection[] = [];
	for (let y = first; y <= last; y++) sections.push({ label: `${y}年`, books: [] });
	books.forEach((book, i) => sections[years[i] - first].books.push(book));
	return sections;
}

export const FOOTPRINT_NOTE = '按月度时长榜汇总，可能不全 · ✓ 当月读完';
export type FootprintState = 'complete' | 'partial' | 'failed' | 'future';

export interface FootprintMonth {
	books: ReadingWallBook[];
	state: FootprintState;
}

/** The monthly ranking is evidence of activity. Never fill gaps from start/end dates. */
export function footprintMonth(
	year: number,
	month: number,
	stats: ReadingStatsResponse | undefined,
	shelf: Map<string, ReadingWallSource>,
	excluded: Set<string>
): FootprintMonth {
	if (!Array.isArray(stats?.readLongest))
		return { books: [], state: stats?.totalReadTime === 0 ? 'complete' : 'failed' };
	const byId = new Map<string, ReadingWallBook>();
	const time = new Date(year, month, 1).getTime() / 1000;
	const end = new Date(year, month + 1, 1).getTime() / 1000;
	for (const row of stats.readLongest) {
		const meta = row?.book;
		const id = String(meta?.bookId ?? '').trim();
		const duration = positive(row?.readTime);
		if (!meta || !id || !duration) continue;
		const source = shelf.get(id);
		if (source?.isArticle || excluded.has(id)) continue;
		// Repeated ranking rows describe the same month's total, not separate sessions.
		if ((byId.get(id)?.readingTime ?? 0) >= duration) continue;
		const finish = source ? finishOf(source) : 0;
		byId.set(id, {
			bookId: id,
			title: meta.title || source?.title || '未知书名',
			author: meta.author || source?.author || '',
			cover: meta.cover || source?.cover,
			time,
			month,
			readingTime: duration,
			finishedThisMonth: finish >= time && finish < end
		});
	}
	const books = Array.from(byId.values()).sort((a, b) => b.readingTime - a.readingTime);
	const reported = Number.parseInt(stats.readStat?.find((s) => s.stat === '读过')?.counts ?? '', 10);
	const shown = books.reduce((sum, book) => sum + book.readingTime, 0);
	const partial = reported > books.length || positive(stats.totalReadTime) > shown;
	return { books, state: partial ? 'partial' : 'complete' };
}

export function footprintSummary(books: ReadingWallBook[], monthStates: FootprintState[]): ReadingWallSummary {
	return {
		count: new Set(books.map((book) => book.bookId)).size,
		readingTime: books.reduce((sum, book) => sum + book.readingTime, 0),
		monthStates
	};
}

export function footprintDuration(seconds: number): string {
	if (seconds < 60) return '<1分';
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}分`;
	return `${Math.floor(minutes / 60)}时${minutes % 60 ? (minutes % 60) + '分' : ''}`;
}

export function wallSectionLabel(
	books: ReadingWallBook[],
	state: FootprintState | undefined,
	showTime: boolean
): string {
	if (state === 'failed') return '未加载';
	if (state === 'future') return '—';
	if (!books.length) return state === 'partial' ? '无可展示记录' : '无';
	const sum = books.reduce((value, book) => value + book.readingTime, 0);
	return [
		state === 'partial' ? '部分' : '',
		`${books.length} 本`,
		state && showTime ? footprintDuration(sum) : ''
	].filter(Boolean).join(' · ');
}

/** “2026”, or the finish-year span such as “2019–2026” for all years. */
export function readingWallYearLabel(year: ReadingWallYear, books: ReadingWallBook[]): string {
	if (year !== ALL_YEARS) return String(year);
	if (!books.length) return '全部';
	const years = books.map((book) => yearOf(book.time));
	const first = Math.min(...years);
	const last = Math.max(...years);
	return first === last ? String(first) : `${first}–${last}`;
}

/** Longest reading time first; ties keep the earlier book. Unknown durations rank last. */
export function rankReadingWall(books: ReadingWallBook[], limit = 10): ReadingWallBook[] {
	return [...books]
		.sort((a, b) => b.readingTime - a.readingTime || a.time - b.time)
		.slice(0, limit);
}

export const MONTH_LABELS = Array.from({ length: 12 }, (_, i) => `${i + 1}月`);
const NUMERALS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
/** “年度十本” (“历年十本” for all years); “年度三本” when fewer books qualify. */
export function topTitle(count: number, all = false): string {
	return `${all ? '历年' : '年度'}${NUMERALS[Math.max(0, Math.min(10, count))]}本`;
}

export function formatReadingHours(seconds: number): string {
	if (seconds <= 0) return '—';
	if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} 分钟`;
	const hours = seconds / 3600;
	return `${hours >= 100 ? Math.round(hours) : Math.round(hours * 10) / 10} 小时`;
}

/** Compact corner badge: “32h”, “2.5h”, “45分”. */
export function formatBadgeHours(seconds: number): string {
	if (seconds <= 0) return '—';
	if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}分`;
	const hours = seconds / 3600;
	return `${hours >= 10 ? Math.round(hours) : Math.round(hours * 10) / 10}h`;
}

export function formatTotalHours(seconds: number): string {
	return String(Math.round(seconds / 3600));
}

export function statusLabel(book: ReadingWallBook, withYear = false): string {
	const date = new Date(book.time * 1000);
	if (book.finishedThisMonth !== undefined)
		return `${book.month + 1}月阅读 ${footprintDuration(book.readingTime)}${book.finishedThisMonth ? ' · 当月读完' : ''}`;
	const day = `${date.getMonth() + 1}月${date.getDate()}日读完`;
	return withYear ? `${date.getFullYear()}年${day}` : day;
}

/** Stable pastel-ish fallback colors for covers that fail to load. */
const FALLBACK_COLORS: [string, string][] = [
	['#2f4858', '#33658a'],
	['#7a3e48', '#b1555f'],
	['#38524a', '#5f8b6a'],
	['#8a5a2b', '#c98b47'],
	['#3d3b6e', '#6764a8'],
	['#1f5f73', '#3c93a3'],
	['#5b4636', '#937259'],
	['#6b2d5c', '#a04f8a']
];
export function fallbackColors(bookId: string): [string, string] {
	let hash = 0;
	for (const char of bookId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
	return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}
