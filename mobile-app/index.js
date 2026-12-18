import './src/database/polyfills';
import 'react-native-gesture-handler';
import React from 'react';
import { AppRegistry } from 'react-native';
import App from './App';

if (__DEV__) {
  console.log('[boot] index.js registering main component');
}

AppRegistry.registerComponent('main', () => App);
