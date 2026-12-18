import { RemoteConfigSnapshot } from './types';

export interface RemoteConfigurationService {
  get(): RemoteConfigSnapshot;
  refresh(): Promise<RemoteConfigSnapshot>;
  setLocalOverrides(partial: Partial<RemoteConfigSnapshot>): Promise<RemoteConfigSnapshot>;
  subscribe(listener: (config: RemoteConfigSnapshot) => void): () => void;
}
