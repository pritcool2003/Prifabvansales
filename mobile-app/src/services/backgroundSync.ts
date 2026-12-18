import { supportsNativeBackgroundTasks } from '../utils/runtime';

const BACKGROUND_SYNC_TASK = 'background-sync-task';

let taskDefined = false;

function getBackgroundModules() {
  const BackgroundFetch = require('expo-background-fetch');
  const TaskManager = require('expo-task-manager');

  return { BackgroundFetch, TaskManager };
}

function defineBackgroundTask() {
  if (!supportsNativeBackgroundTasks || taskDefined) return;

  const { BackgroundFetch, TaskManager } = getBackgroundModules();

  TaskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
    try {
      console.log('Background sync started');
      const { syncEngine } = require('./syncEngine');
      await syncEngine.sync();
      console.log('Background sync completed');

      return BackgroundFetch.BackgroundFetchResult.NewData;
    } catch (error) {
      console.error('Background sync failed:', error);
      return BackgroundFetch.BackgroundFetchResult.Failed;
    }
  });

  taskDefined = true;
}

export async function registerBackgroundSync() {
  if (!supportsNativeBackgroundTasks) {
    console.log('Background sync skipped in Expo Go.');
    return;
  }

  try {
    defineBackgroundTask();

    const { BackgroundFetch, TaskManager } = getBackgroundModules();
    const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK);

    if (isRegistered) {
      console.log('Background sync already registered');
      return;
    }

    await BackgroundFetch.registerTaskAsync(BACKGROUND_SYNC_TASK, {
      minimumInterval: 15 * 60,
      stopOnTerminate: false,
      startOnBoot: true,
    });

    console.log('Background sync registered');
  } catch (error) {
    console.warn('Background sync unavailable:', error);
  }
}

export async function unregisterBackgroundSync() {
  if (!supportsNativeBackgroundTasks) return;

  try {
    const { BackgroundFetch } = getBackgroundModules();
    await BackgroundFetch.unregisterTaskAsync(BACKGROUND_SYNC_TASK);
    console.log('Background sync unregistered');
  } catch (error) {
    console.warn('Failed to unregister background sync:', error);
  }
}

export async function getBackgroundFetchStatus() {
  if (!supportsNativeBackgroundTasks) return 'Unavailable in Expo Go';

  const { BackgroundFetch } = getBackgroundModules();
  const status = await BackgroundFetch.getStatusAsync();
  if (status == null) return 'Unknown';

  const statusMap = {
    [BackgroundFetch.BackgroundFetchStatus.Restricted]: 'Restricted',
    [BackgroundFetch.BackgroundFetchStatus.Denied]: 'Denied',
    [BackgroundFetch.BackgroundFetchStatus.Available]: 'Available',
  };

  return statusMap[status] || 'Unknown';
}
