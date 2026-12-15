import type { MessageKey } from "../i18n";

/** Stable group ids. The visible labels live in src/i18n. */
export const AVATAR_GROUPS = ["organic", "geometric", "expressive", "emblem"] as const;

export type AvatarGroup = (typeof AVATAR_GROUPS)[number];

export const AVATAR_GROUP_KEY: Record<AvatarGroup, MessageKey> = {
  organic: "avatar.group.organic",
  geometric: "avatar.group.geometric",
  expressive: "avatar.group.expressive",
  emblem: "avatar.group.emblem",
};

/**
 * Sixteen solid marks, drawn in a 32×32 view. The order is the hash order:
 * name and color modulo this length.
 */
export const AVATAR_SHAPES = [
  {
    id: "circulo",
    nameKey: "avatar.shape.circulo",
    group: "organic",
    path: "M16 4C22.627 4 28 9.373 28 16C28 22.627 22.627 28 16 28C9.373 28 4 22.627 4 16C4 9.373 9.373 4 16 4H16Z",
  },
  {
    id: "capsula",
    nameKey: "avatar.shape.capsula",
    group: "organic",
    path: "M16.0 4.0C24.57142857142857 4.0 28.0 8.5 28.0 16.0C28.0 23.5 24.57142857142857 28.0 16.0 28.0C7.428571428571428 28.0 4.0 23.5 4.0 16.0C4.0 8.5 7.428571428571428 4.0 16.0 4.0Z",
  },
  {
    id: "gota",
    nameKey: "avatar.shape.gota",
    group: "organic",
    path: "M14.564 4.807Q16 3.193 17.436 4.807C22.872 9.7 28 13.517 28 19.095C28 24.013 22.627 28 16 28C9.373 28 4 24.013 4 19.095C4 13.517 9.128 9.7 14.564 4.807H14.564Z",
    signalCenter: [16, 18] as const,
  },
  {
    id: "nuvem",
    nameKey: "avatar.shape.nuvem",
    group: "organic",
    path: "M9.990213739732715 8.287596514773995C11.30599721080247 2.5236469869884326 19.727011425648907 2.5236469869884326 21.832264979360517 8.575793991163273C28.411182334709295 7.999399038384716 29.726965805779052 16.93352080645234 25.779615392569784 20.391890523123678C27.358555557853492 27.30862995646635 19.200698037221006 30.190604720359133 15.253347624011738 26.15584005090924C9.200743657090861 30.190604720359133 3.1481396901699847 25.291247621741405 5.779706632309496 19.527298093955842C1.832356219100229 14.339743518948834 4.990236549667642 8.575793991163273 9.990213739732715 8.287596514773995Z",
  },
  {
    id: "squircle",
    nameKey: "avatar.shape.squircle",
    group: "geometric",
    path: "M16.0 4.0C26.0 4.0 28.0 6.0 28.0 16.0C28.0 26.0 26.0 28.0 16.0 28.0C6.0 28.0 4.0 26.0 4.0 16.0C4.0 6.0 6.0 4.0 16.0 4.0Z",
  },
  {
    id: "hexagono",
    nameKey: "avatar.shape.hexagono",
    group: "geometric",
    path: "M28 16 22 28H10L4 16L10 4H22L28 16Z",
  },
  {
    id: "pentagono",
    nameKey: "avatar.shape.pentagono",
    group: "geometric",
    path: "M16 4 28 13.167 23.416 28H8.584L4 13.167L16 4Z",
    signalCenter: [16, 17] as const,
  },
  {
    id: "losango",
    nameKey: "avatar.shape.losango",
    group: "geometric",
    path: "M14.661 4.653Q16 3.347 17.339 4.653L27.33 14.695Q28.67 16 27.33 17.305L17.339 27.347Q16 28.653 14.661 27.347L4.67 17.305Q3.33 16 4.67 14.695L14.661 4.653Z",
  },
  {
    id: "gato",
    nameKey: "avatar.shape.gato",
    group: "expressive",
    path: "M4 4 12 8.948Q16 7.959 20 8.948L28 4L27 19.835C26 30.722 6 30.722 5 19.835L4 4Z",
    signalCenter: [16, 17.5] as const,
  },
  {
    id: "flor",
    nameKey: "avatar.shape.flor",
    group: "expressive",
    path: "M16 4C19.7 4 20.3 8.9 23.1 10.3C29.6 12.3 29.6 19.7 23.1 21.7C20.3 23.1 19.7 28 16 28C12.3 28 11.7 23.1 8.9 21.7C2.4 19.7 2.4 12.3 8.9 10.3C11.7 8.9 12.3 4 16 4Z",
  },
  {
    id: "onda",
    nameKey: "avatar.shape.onda",
    group: "expressive",
    path: "M4 8C11 0 19 13 28 4V24C20 32 12 19 4 28V8Z",
  },
  {
    id: "fantasma",
    nameKey: "avatar.shape.fantasma",
    group: "expressive",
    path: "M4.0 15.441860465116278C4.0 8.465116279069768 8.390243902439025 4.0 16.0 4.0C23.609756097560975 4.0 28.0 8.465116279069768 28.0 15.441860465116278V24.093023255813954Q28.0 28.83720930232558 23.902439024390244 25.767441860465116Q20.097560975609756 22.97674418604651 18.04878048780488 26.325581395348838Q16.0 29.674418604651162 13.95121951219512 26.325581395348838Q11.902439024390244 22.97674418604651 8.097560975609756 25.767441860465116Q4.0 28.83720930232558 4.0 24.093023255813954V15.441860465116278Z",
    signalCenter: [16, 16] as const,
  },
  {
    id: "escudo",
    nameKey: "avatar.shape.escudo",
    group: "emblem",
    path: "M14.873 4.228Q16 3.772 17.127 4.228L26.817 7.983Q28 8.47 28 9.505V15.391C28 21.074 23.38 25.235 17.127 27.772Q16 28.228 14.873 27.772C8.62 25.235 4 21.074 4 15.391V9.505Q4 8.47 5.183 7.983L14.873 4.228Z",
  },
  {
    id: "cogumelo",
    nameKey: "avatar.shape.cogumelo",
    group: "emblem",
    path: "M16 4C22.8 4 28 10 28 16Q28 19.5 21.5 19.5L22 26Q16 30 10 26L10.5 19.5Q4 19.5 4 16C4 10 9.2 4 16 4Z",
    signalCenter: [16, 14.5] as const,
  },
  {
    id: "triangulo",
    nameKey: "avatar.shape.triangulo",
    group: "emblem",
    path: "M16 4C20.8 4 24 12 27 19C31 27 23 28 16 28C9 28 1 27 5 19C8 12 11.2 4 16 4Z",
    signalCenter: [16, 18] as const,
  },
  {
    id: "estrela",
    nameKey: "avatar.shape.estrela",
    group: "emblem",
    path: "M13.633308984660335 6.331428571428572Q16.0 1.6685714285714286 18.36669101533966 6.331428571428572L20.9963476990504 10.17142857142857L25.466764061358656 11.268571428571429Q29.93718042366691 12.365714285714287 26.51862673484295 16.205714285714286L23.10007304601899 20.045714285714286L23.62600438276114 24.708571428571428Q24.151935719503285 29.645714285714288 19.681519357195032 27.177142857142858L16.0 24.982857142857142L12.318480642804968 27.177142857142858Q7.848064280496713 29.645714285714288 8.373995617238862 24.708571428571428L8.899926953981009 20.045714285714286L5.481373265157049 16.205714285714286Q2.06281957633309 12.365714285714287 6.533235938641344 11.268571428571429L11.003652300949598 10.17142857142857L13.633308984660335 6.331428571428572Z",
  },
] as const satisfies readonly {
  id: string;
  nameKey: MessageKey;
  group: AvatarGroup;
  path: string;
  signalCenter?: readonly [number, number];
}[];

export type AvatarShape = (typeof AVATAR_SHAPES)[number];
