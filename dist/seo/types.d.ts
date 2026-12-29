export type AuthorConfig = {
    readonly name: string;
    readonly slug: string;
    readonly jobTitle: string;
    readonly bio: string;
    readonly sameAs: readonly string[];
    readonly profilePath?: string;
};
export type SiteConfig = {
    readonly name: string;
    readonly domain: string;
    readonly origin: string;
    readonly contactEmail: string;
    readonly defaultLocale: string;
    readonly description: string;
    readonly themeColor: string;
    readonly backgroundColor: string;
    readonly author: AuthorConfig;
    readonly sameAs: readonly string[];
    readonly launched: string;
    readonly contentSignal?: string;
    readonly country?: string;
    readonly whenToUse?: readonly string[];
    /** Notes for agents (no API, how to link), listed in llms.txt after "When to use". */
    readonly agentNotes?: readonly string[];
    /** false for a site whose live URLs have no trailing slash ("/about"). Default true ("/about/"). */
    readonly trailingSlash?: boolean;
    /** The site's UTC offset ("+05:30"). With it the schema's dates carry a time and that offset, which Google's Rich Results Test asks for. Without it they stay YYYY-MM-DD. */
    readonly utcOffset?: `${"+" | "-"}${number}:${number}`;
};
export type PageType = "home" | "tool" | "howto" | "comparison" | "explainer" | "hub" | "about" | "contact" | "author" | "legal" | "changelog" | "utility";
export type SitePage = {
    readonly path: string;
    readonly title: string;
    readonly description: string;
    readonly keywords: readonly string[];
    readonly type: PageType;
    readonly breadcrumb: string;
    readonly parent: string | null;
    readonly lastUpdated: string;
    /** YYYY-MM-DD the page first went live. Becomes the article's datePublished; without it, lastUpdated is used. */
    readonly published?: string;
    readonly indexable: boolean;
    readonly inNav: boolean;
    readonly inFooter: boolean;
    /** The page's language when it isn't the site's default locale. */
    readonly locale?: string;
    /**
     * Every language this page exists in, as hreflang code to path, the page itself included.
     * Pages in a pair list the same map. Two or more entries emit hreflang links plus x-default
     * (the default locale's path) in the head and the sitemap.
     */
    readonly alternates?: Readonly<Record<string, string>>;
    /** Image paths listed under the page in the sitemap, in page order. */
    readonly images?: readonly string[];
    /** The page's own 1200 x 630 share card, a site path. Feeds og:image, twitter:image and the schema's primary image. */
    readonly ogImage?: string;
};
