/**
 * Loads and validates the two reviewed config files.
 *
 * Both are read once at startup and validated hard. A typo in sources.yaml
 * should crash the worker immediately with a path to the bad field, not
 * quietly disable trust checking for one outlet.
 */
import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { getDomain } from 'tldts';

import {
  EntitiesFile,
  SourcesFile,
  type Entity,
  type SourceConfig,
} from './schema.js';
import { configFile } from './paths.js';

export interface LoadedConfig {
  sources: SourceConfig[];
  entities: Entity[];
  /** entity_id -> Entity, for the pipeline context. */
  entityById: Map<string, Entity>;
  /**
   * Registrable domain -> source. Built once so the trust check is a map
   * lookup rather than a scan over every source for every candidate URL.
   */
  sourceByDomain: Map<string, SourceConfig>;
  /**
   * The trust gate. Uses the public-suffix list so that
   * `uk.reuters.com` resolves to reuters.com and passes, while
   * `reuters.com.evil.co` resolves to evil.co and does not.
   */
  trustedSource(url: string): SourceConfig | null;
}

export async function loadConfig(): Promise<LoadedConfig> {
  const [sourcesRaw, entitiesRaw] = await Promise.all([
    readFile(configFile.sources, 'utf8'),
    readFile(configFile.entities, 'utf8'),
  ]);

  const { sources } = SourcesFile.parse(parseYaml(sourcesRaw));
  const { entities } = EntitiesFile.parse(parseYaml(entitiesRaw));

  const enabledSources = sources.filter((s) => s.enabled);
  const enabledEntities = entities.filter((e) => e.enabled);

  const sourceByDomain = new Map<string, SourceConfig>();
  for (const source of enabledSources) {
    for (const domain of source.domains) {
      const registrable = getDomain(domain) ?? domain;
      if (sourceByDomain.has(registrable)) {
        throw new Error(
          `sources.yaml: domain "${registrable}" is claimed by both ` +
          `"${sourceByDomain.get(registrable)?.id}" and "${source.id}"`,
        );
      }
      sourceByDomain.set(registrable, source);
    }
  }

  const entityById = new Map(enabledEntities.map((e) => [e.id, e]));

  return {
    sources: enabledSources,
    entities: enabledEntities,
    entityById,
    sourceByDomain,
    trustedSource(url: string): SourceConfig | null {
      let host: string;
      try {
        host = new URL(url).hostname;
      } catch {
        return null; // unparseable URL is untrusted by definition
      }
      const registrable = getDomain(host);
      if (!registrable) return null;
      return sourceByDomain.get(registrable) ?? null;
    },
  };
}
