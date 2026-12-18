import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  FlatList,
  Image,
  ActivityIndicator,
  ScrollView,
  SafeAreaView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export const Box = ({ children, style, ...props }: any) => (
  <View style={[styles.box, style]} {...props}>
    {children}
  </View>
);

export const VStack = ({ children, space = 0, style = {}, ...props }: any) => (
  <View style={[{ gap: space }, style]} {...props}>
    {children}
  </View>
);

export const HStack = ({ children, space = 0, style = {}, ...props }: any) => (
  <View style={[{ flexDirection: 'row', gap: space }, style]} {...props}>
    {children}
  </View>
);

export const CustomText = ({ style, ...props }: any) => (
  <Text style={[styles.text, style]} {...props} />
);

export const Button = ({
  children,
  onPress,
  variant = 'solid',
  colorScheme = 'blue',
  size = 'md',
  style,
  ...props
}: any) => {
  const buttonStyle = [
    styles.button,
    variant === 'outline' ? styles.buttonOutline : styles.buttonSolid,
    style,
  ];

  return (
    <TouchableOpacity style={buttonStyle} onPress={onPress} {...props}>
      <Text style={styles.buttonText}>{children}</Text>
    </TouchableOpacity>
  );
};

export const Input = ({ placeholder, value, onChangeText, style, ...props }: any) => (
  <TextInput
    placeholder={placeholder}
    value={value}
    onChangeText={onChangeText}
    style={[styles.input, style]}
    {...props}
  />
);

export const Badge = ({ children, colorScheme = 'blue', style, ...props }: any) => (
  <View style={[styles.badge, { backgroundColor: getBadgeColor(colorScheme) }, style]} {...props}>
    <Text style={styles.badgeText}>{children}</Text>
  </View>
);

export const Spinner = ({ color = '#3B82F6', size = 'lg', ...props }: any) => (
  <ActivityIndicator size={size === 'lg' ? 'large' : 'small'} color={color} {...props} />
);

export const Skeleton = ({ h = 20, w, style = {}, ...props }: any) => (
  <View
    style={[
      styles.skeleton,
      { height: h, width: w },
      style,
    ]}
    {...props}
  />
);

export const useToast = () => ({
  show: ({ title, description }: any) => {
    console.log(`${title}: ${description}`);
  },
});

const styles = StyleSheet.create({
  box: {
    backgroundColor: 'transparent',
  },
  text: {
    color: '#1F2937',
    fontSize: 16,
  },
  button: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonSolid: {
    backgroundColor: '#3B82F6',
  },
  buttonOutline: {
    borderWidth: 1,
    borderColor: '#3B82F6',
    backgroundColor: 'white',
  },
  buttonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: '#1F2937',
  },
  badge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  badgeText: {
    color: 'white',
    fontSize: 12,
    fontWeight: '600',
  },
  skeleton: {
    backgroundColor: '#E5E7EB',
    borderRadius: 4,
  },
});

function getBadgeColor(colorScheme: string): string {
  const colors: { [key: string]: string } = {
    blue: '#3B82F6',
    green: '#10B981',
    red: '#EF4444',
    yellow: '#F59E0B',
    purple: '#8B5CF6',
    gray: '#6B7280',
  };
  return colors[colorScheme] || colors.blue;
}
