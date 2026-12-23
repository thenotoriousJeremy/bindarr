import { Archive, Award, BookOpen, Box, Layers, Swords } from 'lucide-react';

const ICONS = {
  Binder: BookOpen, 'Toploader Binder': Layers, 'Toploader Box': Layers, 'Graded Slab Box': Award, 'Deck Box': Swords, Box,
};

export default function PlaceIcon({ type, size = 24 }) {
  const Icon = ICONS[type] || Archive;
  return <Icon size={size} aria-hidden="true" />;
}
