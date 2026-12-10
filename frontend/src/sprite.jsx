import {useLayoutEffect, useRef} from 'react';

const CAST = [
  {
    tint: '#ad95ff', glass: '#eae0ff', accent: '#7753e6', shade: '#482e9f', helmet: '#30244e',
    sprite: [
      '................', '......aaaa......', '....aallllaa....', '...alllllllla...',
      '..alllggggllla..', '..alggegeggla...', '..algggggglla...', '...allllllda....',
      '....addddda.....', '.....ahha.......', '...aallllaa.....', '..alldlldlla....',
      '..alldlldlla....', '...adddddaa.....', '....da..da......', '...aaa..aaa.....',
    ],
  },
  {
    tint: '#72dfdd', glass: '#c8fcf5', accent: '#369eac', shade: '#265766', helmet: '#203c57',
    sprite: [
      '......a.........', '......l.........', '.....ala........', '...aaaaaaa......',
      '..alllllllaa....', '..alggggllla....', '..algegellla....', '..algggglldaa...',
      '..aldddddldaa...', '...aaaaaaa......', '..alhhlllla.....', '.allddllllda....',
      '.allddllllda....', '..addddddaa.....', '...ad...ad......', '..aaa...aaa.....',
    ],
  },
  {
    tint: '#f6ad78', glass: '#fff1bf', accent: '#dd824e', shade: '#8d4c45', helmet: '#482f48',
    sprite: [
      '................', '.....aa..aa.....', '....allaaalla...', '...alllllllla...',
      '..allgggglllla..', '..alggegelllaa..', '..algggggllada..', '...aldddllaa....',
      '....addddaa.....', '.....ahhaa......', '...aalhllaa.....', '..allaallaala...',
      '..alllaallala...', '...addaaaaaa....', '...ad....ad.....', '..aaa....aaa....',
    ],
  },
  {
    tint: '#acdf8b', glass: '#f0ffca', accent: '#6baf6f', shade: '#395e65', helmet: '#2a3d44',
    sprite: [
      '................', '......aa........', '.....alla.......', '....allllaa.....',
      '...allglllla....', '..allggaaglla...', '..allggegglla...', '..allggggglla...',
      '...alddlllda....', '....addddaa.....', '....ahlhlaa.....', '...alhlhlaaa....',
      '..alllhlllda....', '...adddddaa.....', '...ad...ad......', '..aaa...aaa.....',
    ],
  },
];

export function AgentSprite({index}) {
  const variant = CAST[Math.max(index, 0) % CAST.length];
  const canvas = useRef(null);
  useLayoutEffect(() => {
    const context = canvas.current.getContext('2d');
    const shade = {a: variant.helmet, l: variant.accent, d: variant.shade, h: variant.tint, g: variant.glass, e: '#16172c'};
    context.clearRect(0, 0, 16, 16);
    variant.sprite.forEach((row, y) => [...row].forEach((pixel, x) => {
      if (pixel === '.') return;
      context.fillStyle = shade[pixel];
      context.fillRect(x, y, 1, 1);
    }));
  }, [variant]);
  return <canvas className="agent-sprite" width="16" height="16" ref={canvas} aria-hidden="true"/>;
}
