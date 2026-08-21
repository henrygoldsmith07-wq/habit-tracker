export declare function requireEnv(name: string): string;

export declare function optionalEnv(name: string, fallback?: string): string | undefined;

export declare type EnvManifest = Record<string, "required" | "optional">;

export declare function envReport(manifest: EnvManifest): { missing: string[]; present: string[] };

export declare function assertEnv(manifest: EnvManifest): void;
