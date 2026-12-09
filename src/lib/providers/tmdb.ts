import { Provider, HomePageRow, ContentItem, MovieDetails, Episode, VideoResponse } from './types';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';

// Public test HLS streams (placeholder video: TMDB provides metadata only, not streams).
const TEST_STREAMS = [
    'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
];

function streamFor(id: string): string {
    let h = 0;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return TEST_STREAMS[h % TEST_STREAMS.length];
}

async function tmdb<T = any>(path: string, params: Record<string, string | number> = {}): Promise<T | null> {
    const key = process.env.TMDB_API_KEY;
    if (!key) {
        console.error('TMDB_API_KEY is not set');
        return null;
    }
    const qs = new URLSearchParams({ api_key: key, language: 'en-US', ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
    try {
        const res = await fetch(`${API}${path}?${qs}`, { next: { revalidate: 600 } });
        if (!res.ok) return null;
        return (await res.json()) as T;
    } catch (e) {
        console.error('TMDB fetch failed', path, e);
        return null;
    }
}

const poster = (p?: string | null) => (p ? `${IMG}/w500${p}` : '');
const backdrop = (p?: string | null) => (p ? `${IMG}/w1280${p}` : undefined);

function toItem(r: any, type: 'movie' | 'tv'): ContentItem | null {
    const t = r.media_type || type;
    if (t !== 'movie' && t !== 'tv') return null;
    if (!r.poster_path) return null;
    return {
        id: `tmdb:${t}:${r.id}`,
        title: r.title || r.name || 'Untitled',
        coverImage: poster(r.poster_path),
        type: t === 'tv' ? 'series' : 'movie',
    };
}

function parseId(id: string): { type: 'movie' | 'tv'; num: string } | null {
    const m = /^tmdb:(movie|tv):(\d+)$/.exec(id);
    return m ? { type: m[1] as 'movie' | 'tv', num: m[2] } : null;
}

export const TmdbProvider: Provider = {
    name: 'TMDB',

    async fetchHome(): Promise<Promise<HomePageRow[]>[]> {
        const row = async (name: string, path: string, type: 'movie' | 'tv'): Promise<HomePageRow[]> => {
            const data = await tmdb(path);
            const contents = ((data?.results as any[]) || []).map((r) => toItem(r, type)).filter((x): x is ContentItem => !!x);
            return contents.length ? [{ name, contents }] : [];
        };
        return [
            row('Trending Movies', '/trending/movie/week', 'movie'),
            row('Trending TV Shows', '/trending/tv/week', 'tv'),
            row('Popular Movies', '/movie/popular', 'movie'),
            row('Top Rated Movies', '/movie/top_rated', 'movie'),
            row('Popular TV Shows', '/tv/popular', 'tv'),
        ];
    },

    async search(query: string): Promise<ContentItem[]> {
        const data = await tmdb('/search/multi', { query, include_adult: 'false' });
        return ((data?.results as any[]) || []).map((r) => toItem(r, 'movie')).filter((x): x is ContentItem => !!x);
    },

    async fetchDetails(id: string, includeEpisodes: boolean = true): Promise<MovieDetails | null> {
        const p = parseId(id);
        if (!p) return null;
        const d = await tmdb(`/${p.type}/${p.num}`);
        if (!d) return null;

        let episodes: Episode[] = [];
        if (p.type === 'movie') {
            episodes = [{ id, title: d.title, number: 1, season: 1, coverImage: backdrop(d.backdrop_path), sourceMovieId: id }];
        } else if (includeEpisodes) {
            const seasons = ((d.seasons as any[]) || []).filter((s) => s.season_number > 0).slice(0, 10);
            const results = await Promise.all(seasons.map((s) => tmdb(`/tv/${p.num}/season/${s.season_number}`)));
            results.forEach((s, i) => {
                const sn = seasons[i].season_number;
                ((s?.episodes as any[]) || []).forEach((e) => {
                    episodes.push({
                        id: `tmdb:tv:${p.num}:${sn}:${e.episode_number}`,
                        title: e.name || `Episode ${e.episode_number}`,
                        number: e.episode_number,
                        season: sn,
                        description: e.overview,
                        coverImage: e.still_path ? `${IMG}/w500${e.still_path}` : undefined,
                        sourceMovieId: id,
                    });
                });
            });
        }

        const date: string = d.release_date || d.first_air_date || '';
        return {
            id,
            title: d.title || d.name,
            description: d.overview,
            coverImage: poster(d.poster_path),
            backgroundImage: backdrop(d.backdrop_path),
            year: date ? Number(date.slice(0, 4)) : undefined,
            score: typeof d.vote_average === 'number' ? Math.round(d.vote_average * 10) / 10 : undefined,
            tags: ((d.genres as any[]) || []).map((g) => g.name),
            episodes,
        };
    },

    async fetchStreamUrl(movieId: string, episodeId: string): Promise<VideoResponse | null> {
        return { videoUrl: streamFor(episodeId || movieId), subtitles: [], qualities: [], headers: {} };
    },
};
