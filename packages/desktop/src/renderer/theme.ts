import { createDarkTheme, createLightTheme, type BrandVariants, type Theme } from '@fluentui/react-components';

/** Petrol: the colour of the frame and of everything that can be pressed. */
const petrol: BrandVariants = {
  10: '#021114', 20: '#071D21', 30: '#0B2A30', 40: '#0E373F', 50: '#0F444E', 60: '#0E525E', 70: '#0B616F', 80: '#0A6F7E',
  90: '#21808E', 100: '#3B919D', 110: '#54A2AD', 120: '#6EB3BC', 130: '#89C4CB', 140: '#A5D5DA', 150: '#C2E5E8', 160: '#E0F3F5',
};

const shared: Partial<Theme> = {
  fontFamilyBase: "'Readex Pro Variable', 'Segoe UI Variable', 'Segoe UI', Tahoma, sans-serif",
  borderRadiusMedium: '10px',
  borderRadiusSmall: '7px',
  borderRadiusLarge: '12px',
};

export const lightTheme: Theme = {
  ...createLightTheme(petrol),
  ...shared,
  colorNeutralForeground1: '#10262B',
  colorNeutralForeground2: '#2C454B',
  colorNeutralForeground3: '#4C656B',
  colorNeutralStroke1: '#C3D3D5',
  colorNeutralStroke2: '#DCE7E8',
  colorNeutralStrokeAccessible: '#6C868B',
};

export const darkTheme: Theme = {
  ...createDarkTheme(petrol),
  ...shared,
  colorBrandForeground1: '#6EB3BC',
  colorNeutralBackground1: '#102A31',
  colorNeutralBackground1Hover: '#173840',
  colorNeutralBackground1Pressed: '#0D232A',
  colorNeutralBackground3: '#0D232A',
  colorNeutralForeground1: '#E9F4F5',
  colorNeutralForeground2: '#C3D8DB',
  colorNeutralForeground3: '#9BB6BB',
  colorNeutralStroke1: '#2E4F57',
  colorNeutralStroke2: '#20414A',
  colorNeutralStrokeAccessible: '#7B9AA0',
};
