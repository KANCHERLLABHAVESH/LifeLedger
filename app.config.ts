import type { ExpoConfig } from 'expo/config';
import staticConfig from './app.json';

/** Keep native configuration typed and expose only the non-secret EAS project identifier. */
export default ({ config }: { config: ExpoConfig }): ExpoConfig => {
  const base = { ...staticConfig.expo, ...config } as ExpoConfig;
  const easProjectId = process.env.EAS_PROJECT_ID?.trim();
  return {
    ...base,
    extra: {
      ...base.extra,
      ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
    },
  };
};
