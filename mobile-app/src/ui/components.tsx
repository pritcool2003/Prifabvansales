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
import { themed, tone } from '../theme';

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
      <Text style={[styles.buttonText, variant === 'outline' && styles.buttonOutlineText]}>{children}</Text>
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

export const Spinner = ({ color = tone.accent, size = 'lg', ...props }: any) => (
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

const styles = themed(() => StyleSheet.create({
  box: {
    backgroundColor: 'transparent',
  },
  text: {
    color: tone.text,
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
    backgroundColor: tone.accent,
  },
  buttonOutline: {
    borderWidth: 1,
    borderColor: tone.accent,
    backgroundColor: tone.surface,
  },
  buttonText: {
    color: tone.onAccent,
    fontSize: 16,
    fontWeight: '600',
  },
  buttonOutlineText: {
    color: tone.accent,
  },
  input: {
    borderWidth: 1,
    borderColor: tone.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: tone.text,
  },
  badge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  badgeText: {
    color: tone.onAccent,
    fontSize: 12,
    fontWeight: '600',
  },
  skeleton: {
    backgroundColor: tone.raised,
    borderRadius: 4,
  },
}));

function getBadgeColor(colorScheme: string): string {
  const colors: { [key: string]: string } = {
    blue: tone.accent,
    green: tone.success,
    red: tone.danger,
    yellow: tone.warning,
    purple: tone.special,
    gray: tone.textMuted,
  };
  return colors[colorScheme] || colors.blue;
}
