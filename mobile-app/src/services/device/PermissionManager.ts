import { PermissionName, PermissionStatus } from './types';

export interface PermissionManager {
  check(permission: PermissionName): Promise<PermissionStatus>;
  request(permission: PermissionName): Promise<PermissionStatus>;
  ensure(permission: PermissionName): Promise<void>;
}
