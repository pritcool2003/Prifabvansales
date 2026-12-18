import { registerRootComponent } from 'expo';
import App from './App';

console.log('🌐 [WEB-ENTRY] Web entry point loaded');
console.log('🌐 [WEB-ENTRY] App component:', typeof App, App);

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures the component is mounted on web
registerRootComponent(App);

console.log('🌐 [WEB-ENTRY] App registered with registerRootComponent');
