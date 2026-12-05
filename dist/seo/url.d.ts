export declare function withTrailingSlash(path: string): string;
export declare function absoluteUrl(origin: string, path: string): string;
export declare function withoutTrailingSlash(path: string): string;
export declare function sitePath(site: {
    readonly trailingSlash?: boolean;
}, path: string): string;
export declare function siteUrl(site: {
    readonly origin: string;
    readonly trailingSlash?: boolean;
}, path: string): string;
