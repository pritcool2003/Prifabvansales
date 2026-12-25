import './src/database/polyfills';
import 'react-native-gesture-handler';
import React from 'react';
import { AppRegistry, Platform } from 'react-native';
import App from './App';

if (__DEV__) {
  console.log('[boot] index.js registering main component');
}

AppRegistry.registerComponent('main', () => App);

// the browser preview has no native host that starts the app
if (Platform.OS === 'web') AppRegistry.runApplication('main', { rootTag: document.getElementById('root') });
