import { createElement, Sprout, LayoutDashboard, MapPinned, CloudRain, FileText, Camera,
  ListChecks, Clock3, CircleCheck, ArrowRight, Mountain, Menu, ScanLine, Upload, ShieldCheck, Eye, EyeOff } from 'lucide';

const symbols = { Sprout, LayoutDashboard, MapPinned, CloudRain, FileText, Camera, ListChecks,
  Clock3, CircleCheck, ArrowRight, Mountain, Menu, ScanLine, Upload, ShieldCheck, Eye, EyeOff };

export function icon(name, size = 19) {
  const svg = createElement(symbols[name]);
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}
