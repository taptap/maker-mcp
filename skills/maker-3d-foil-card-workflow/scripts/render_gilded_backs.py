"""Render a gilded reverse and its foil finish map in the compiler's linear 0..1 range."""
from __future__ import annotations

import argparse
import math
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageColor

PALETTES = {
    'obsidian-astrolabe': '#589fea',
    'emerald-arch': '#23dfad',
    'amethyst-serpent': '#bf76f3',
    'cyber-chrome': '#e0e9fa',
    'chibi-candy': '#ed75ce',
    'otome-velvet': '#ce405e',
}
SIZE = (1024, 1536)


def engraving(style):
    # Centred design grid (+/-256, +/-384), four samples per unit before downsampling.
    plate = Image.new('L', (2048, 3072))
    draw = ImageDraw.Draw(plate)

    def xy(x, y):
        return round(1024 + x * 4), round(1536 + y * 4)

    def line(points, width=1, tone=220):
        draw.line([xy(*p) for p in points], tone, round(width * 4), joint='curve')

    def disc(x, y, radius, width=0, tone=235):
        box = (xy(x-radius, y-radius), xy(x+radius, y+radius))
        if width:
            draw.ellipse(box, outline=tone, width=round(width * 4))
        else:
            draw.ellipse(box, fill=tone)

    def star(x, y, w, h, tone=255):
        points = [(0,-h),(.18*w,-.18*h),(w,0),(.18*w,.18*h),
                  (0,h),(-.18*w,.18*h),(-w,0),(-.18*w,-.18*h)]
        draw.polygon([xy(x+dx, y+dy) for dx,dy in points], tone)

    def bezier(a, b, c, d):
        return [tuple((1-t)**3*i + 3*t*(1-t)**2*j + 3*t*t*(1-t)*k + t**3*l
                      for i,j,k,l in zip(a,b,c,d)) for t in np.linspace(0,1,60)]

    def leaf(x, y, dx, dy, w):
        nx, ny = -dy*w/math.hypot(dx,dy), dx*w/math.hypot(dx,dy)
        def side(s):
            return bezier((x,y),(x+dx*.62+nx*s,y+dy*.62+ny*s),
                          (x+dx*.82,y+dy*.82),(x+dx,y+dy))
        draw.polygon([xy(*p) for p in side(1)+side(-.65)[::-1]], 206)
        line([(x,y),(x+dx*.7,y+dy*.7)], .75, 48)

    def polar(r, a):
        return r*math.sin(a), -r*math.cos(a)

    emerald = style == 'emerald-arch'
    serpent = style == 'amethyst-serpent'
    for inset, width in [(7,1),(13,2.25),(18,.75),(24,.75)]:
        draw.rounded_rectangle((xy(-256+inset,-384+inset),xy(256-inset,384-inset)),
                               84-inset*2, outline=235, width=round(width*4))
    for sx in (-1,1):
        for sy in (-1,1):
            def quarter(path, width=1, tone=220):
                line([(sx*x, sy*y) for x,y in path], width, tone)

            for offset,width in [(0,2.5),(7,.75),(16,1.25),(21,.5)]:
                top = 328-offset
                side = 217-offset
                bend = 108 if emerald else 172
                quarter(bezier((0,top),(bend,top-68 if emerald else top),
                               (side,238),(side,124))+[(side,0)], width)
            quarter(bezier((30,349),(202,373),(164,245),(218,242)), 1.5)
            quarter(bezier((238,164),(232,265),(117,292),(175,337)), 1.25)
            for x,y,r in [(202,324,23),(199,325,15),(107,342,4),(223,214,4)]:
                disc(sx*x,sy*y,r,1.25)
            star(202*sx,324*sy,14,20)
            for x,y,dx,dy in [(147,330,26,-43),(144,332,19,15),(124,339,16,-25),
                              (213,248,-19,39),(213,248,9,51),(186,275,-6,28),
                              (184,344,38,7),(151,345,27,9),(223,194,-9,-50)]:
                leaf(sx*x,sy*y,sx*dx,sy*dy,13)
            for j in range(8):
                quarter(bezier((0,310),(46+j*14,267),(119+j*12,234),(191,107-j*9)),.5,115)
            for k in range(10):
                disc(sx*226, sy*(25+15*k), 1.4 if k%3 else 2.6)
            quarter([(0,298),(27,330),(0,361)],1.75)
            quarter([(0,267),(13,296),(0,316)],1)
            quarter([(207,0),(226,22),(244,0)],1.5)
            if emerald:
                for j in range(5):
                    quarter(bezier((0,219),(30+j*17,182),(150,173-j*16),(0,0)),1.5)
                    leaf(sx*(35+21*j),sy*(170-16*j),sx*19,sy*39,11)
        star(226*sx,0,10,17)
        star(0,330*sx,15,25)
        line([(0,sx*304),(0,sx*203)],.75)
        for k in range(4):
            disc(0,sx*(210+14*k),2+k%2)
        star(0,sx*267,11,19)

    rng = np.random.default_rng(681)
    for _ in range(320):
        x,y = rng.uniform(-187,187), rng.uniform(-260,260)
        if (x/191)**2+(y/273)**2 < 1 and math.hypot(x,y)>105:
            if rng.random()<.1:
                star(x,y,3,6,192)
            else:
                disc(x,y,rng.uniform(.35,1.25),tone=160)
    for k in range(128):
        angle = math.tau*k/128
        line([polar(76,angle),polar(rng.uniform(115,179),angle)],.5,95 if k%4 else 166)
    if serpent:
        # A pair of scaled, tapering snakes winding around the lunar medallion.
        for sign in (-1,1):
            path = bezier((0,212),(213,91),(106,-49),(116,-115))
            path += bezier((116,-115),(120,-202),(-49,-198),(-44,-127))
            for i,(x,y) in enumerate(path):
                size = min(11,i*.23+1)+max(0,i-111)*.7
                disc(x*sign,y*sign,size, tone=245)
                disc(x*sign,y*sign,size*.8, tone=45)
                if i%2 == 0:
                    disc(x*sign,y*sign,size*.52,1,186)
            leaf(-45*sign,-145*sign,13*sign,39*sign,41)
            disc(-37*sign,-124*sign,2,tone=0)
    elif not emerald:
        for radius,width in [(155,1),(149,2),(128,.75),(111,2),(106,.75)]:
            disc(0,0,radius,width)
        for k in range(120):
            a = k*math.tau/120
            line([polar(147,a),polar(130 if k%5==0 else 139,a)],1.5 if k%5==0 else .75)
            if k%15==0:
                x,y=polar(119,a)
                disc(x,y,10,tone=10)
                disc(x,y,9,1)
                star(x,y,6,8)
        for sign in (-1,1):
            disc(0,sign*183,15)
            disc(0,sign*177,14,tone=0)
    for radius,width in [(85,1),(80,2.5),(73,.75),(55,1)]:
        disc(0,0,radius,width)
    for k in range(8):
        a=k*math.pi/4
        tip=polar(69 if k%2 else (184 if emerald and k%4==0 else 103),a)
        left,right=polar(27,a-.39),polar(27,a+.39)
        line([left,tip,right],2)
        draw.polygon([xy(*p) for p in [left,tip,polar(33,a)]],199)
    star(0,0,42,63)
    disc(0,0,19,tone=21)
    disc(0,0,16,2)
    star(0,0,13,18)
    return plate.resize(SIZE,Image.Resampling.LANCZOS)


def themed_back(style, accent):
    # Draw in centred 512 x 768 design units, downsample after all ornaments.
    art = Image.new('RGB', (2048, 3072))
    pen = ImageDraw.Draw(art)
    white = '#faffff'
    cream, mint, pink, yellow = '#fff9ea', '#72ffe8', '#ff82b7', '#ffe660'
    rose, silver = '#e9ad96', '#ffebe6'

    def pt(x, y):
        return round(1024 + 4*x), round(1536 + 4*y)

    def line(points, color, width=1):
        pen.line([pt(*p) for p in points], color, round(width*4), joint='curve')

    def polygon(points, color, trim=None, width=1):
        pen.polygon([pt(*p) for p in points], color)
        if trim:
            line(points + [points[0]], trim, width)

    def dot(x, y, r, color, width=0):
        box = (pt(x-r, y-r), pt(x+r, y+r))
        if width:
            pen.ellipse(box, outline=color, width=round(width*4))
        else:
            pen.ellipse(box, fill=color)

    def star(x, y, r, color, n=4, ratio=.25):
        points = []
        for j in range(n*2):
            a = j*math.pi/n
            length = r if j%2 == 0 else r*ratio
            points.append((x+length*math.sin(a), y-length*math.cos(a)))
        polygon(points, color)
        return points

    def frame(inset, radius, color, width):
        pen.rounded_rectangle((pt(-256+inset, -384+inset), pt(256-inset, 384-inset)),
                              radius*4, outline=color, width=round(width*4))

    def heart(x, y, r):
        pts = [(x+r*math.sin(a)**3, y-r*(13*math.cos(a)-5*math.cos(2*a)
                -2*math.cos(3*a)-math.cos(4*a))/16) for a in np.linspace(0, math.tau, 80)]
        polygon(pts, pink, cream, 2.5)
        dot(x-r*.52, y-r*.38, r*.14, white)

    cyber = style == 'cyber-chrome'
    candy = style == 'chibi-candy'
    if cyber:
        # Asymmetric fan-out. Parallel traces follow the top and right edges,
        # leaving a large, uninterrupted black field below the insignia.
        frame(3, 17, '#989898', 1)

        def bus(path, count, dx, dy):
            for k in range(count):
                trace = [(x+k*dx, y+k*dy) for x,y in path]
                tone = ('#bbbbbb','#7a7a7a','#a4a4a4','#737373')[k%4]
                line(trace, tone, 1.4 if k%4 else 1.8)
                dot(*trace[-1], 1.1, tone)

        bus([(-62,-390),(-62,-355),(-5,-298),(-5,-240),(-48,-197),(-48,-134)], 6, 9, -4)
        bus([(16,-390),(16,-357),(68,-305),(107,-305),(136,-276)], 5, 14, -8)
        bus([(264,-362),(174,-272),(102,-272),(35,-205),(35,-147)], 7, 0, 10)
        bus([(263,-227),(169,-133),(136,-133),(85,-82)], 5, 0, 11)
        bus([(-269,-246),(-209,-246),(-148,-307),(-78,-307)], 4, 0, 10)
        bus([(-272,-163),(-139,-163),(-86,-216),(-86,-259)], 5, -8, -9)
        bus([(-270,-121),(-189,-121),(-171,-103),(-93,-103),(-33,-163)], 4, 0, 9)
        bus([(-259,-370),(-192,-303),(-192,-292)], 3, 0, 12)
        bus([(268,100),(169,1),(122,1),(101,-20)], 6, 0, 11)
        bus([(265,216),(195,146),(130,146),(104,120),(51,120)], 4, 0, 10)
        bus([(264,213),(185,292),(185,317),(150,352)], 4, 14, 0)
        bus([(-263,152),(-206,95),(-123,95),(-104,76)], 3, 0, 11)
        line([(-155,329),(-28,329)], '#acacac', 1)
        line([(28,329),(155,329)], '#acacac', 1)
        for k in range(-2,3):
            line([(k*8-3,333),(k*8+3,325)], '#d8d8d8', 3)

        # Polished swept vanes cut from a folded strip, outlined in black enamel.
        for sx in (-1,1):
            def wing(points):
                return [(sx*x,y) for x,y in points]

            for fl in range(2):
                ax, ay = (1,-1) if fl else (.78,1)
                def vane(points):
                    return wing([(x*ax,y*ay) for x,y in points])

                tip = [(48,15),(104,34),(142,76),(181,105),(211,109),(165,106),
                       (126,92),(96,66),(64,56),(28,89),(38,52)]
                polygon(vane(tip), '#121212', '#070707', 8)
                polygon(vane(tip), '#353535', '#fdfdfd', 2)
                polygon(vane([(48,15),(104,34),(142,76),(181,105),(130,82),(84,43)]), '#f8f8f8')
                polygon(vane([(45,40),(91,51),(137,91),(96,66),(64,56),(30,85)]), '#cbcbcb')
                polygon(vane([(88,64),(99,108),(119,125),(104,107),(101,79)]), '#e8e8e8')
                polygon(vane([(124,54),(147,57),(165,80),(136,64)]), '#ececec')
            # Paired beveled chevrons around a floating central cut stone.
            plate = [(11,28),(58,-29),(153,-29),(129,-8),(74,-8),(29,47),(6,47)]
            plate = [(x,y*sx) for x,y in plate]
            polygon(wing(plate), '#e6e6e6', '#080808', 14)
            polygon(wing(plate), '#efefef', '#e3e3e3', 2)
            polygon(wing([(77,-8*sx),(129,-8*sx),(153,-29*sx),(119,-15*sx)]), '#888888')
        polygon([(0,-32),(31,0),(0,32),(-31,0)], '#141414', '#dddddd', 3)
        polygon([(0,-21),(19,0),(0,21),(-19,0)], '#ffffff')
    elif candy:
        for inset, color, width in [(9, cream, 6),(17,pink,5),(27,mint,2.5)]:
            frame(inset, 62-inset, color, width)
        for sign in (-1,1):
            for i in range(-3,4):
                dot(i*33, sign*337, 4 if i%2 else 6, (cream, mint, pink)[i%3])
            for i in range(-6,7):
                dot(sign*206, i*40, 3.5, cream)
            for sx in (-1,1):
                heart(165*sx, 295*sign, 29)
                star(151*sx, 167*sign, 29, cream, 5, .56)
                star(151*sx, 167*sign, 24, yellow, 5, .56)
                star(79*sx, 233*sign, 19, mint)
                dot(174*sx, 222*sign, 9, pink, 4)
                dot(114*sx, 278*sign, 6, cream)
                star(184*sx, 75*sign, 13, pink)
                star(48*sx, 288*sign, 11, cream)
        shield = [(0,-147),(93,-116),(144,-110),(144,-24)]
        shield += [(144*math.cos(a), -24+196*math.sin(a)) for a in np.linspace(0, math.pi/2, 48)]
        shield += [(-x,y) for x,y in shield[-2:0:-1]]
        for scale, color in [(1.08,cream),(1.02,pink),(.94,mint),(.88,'#8558de'),(.81,'#6139b2')]:
            polygon([(x*scale,y*scale) for x,y in shield], color)
        # Rounded five-point enamel badge with a contrasting inset and cheek dots.
        for radius,color in [(103,'#ce5199'),(98,cream),(91,yellow)]:
            points = star(0,5,radius,color,5,.61)
            line(points + [points[0]],color,23)
            for x0,y0 in points:
                dot(x0,y0,11.5,color)
        for sx in (-1,1):
            dot(26*sx,0,8,'#552960')
            dot(26*sx-2,-3,2.6,white)
            dot(43*sx,16,8,pink)
        pen.arc((pt(-11,7),pt(11,26)),0,180,'#552960',16)
        polygon([(-54,-169),(-68,-229),(-31,-205),(0,-254),(31,-205),(68,-229),(54,-169)],
                yellow,cream,5)
        for x0,y0 in [(-68,-229),(0,-254),(68,-229)]:
            dot(x0,y0,10,cream)
            dot(x0,y0,6,pink)
        heart(0,246,31)
        star(0,-209,15,pink)
    else:
        frame(9, 22, rose, 1.5)
        frame(16, 18, silver, .75)
        frame(27, 81, rose, 1)
        for sx in (-1,1):
            for sy in (-1,1):
                for inset in (0,6,18):
                    pts = [(sx*(205-inset)*math.sin(a), sy*(328-inset)*(1-a/1.571)**.66)
                           for a in np.linspace(0,math.pi/2,100)]
                    line(pts,rose,1.6 if inset==0 else .75)
                for i in range(18):
                    a=i*.079
                    x0=sx*211*math.sin(a)
                    y0=sy*344*(1-a/1.571)**.66
                    dot(x0,y0,11,rose,.75)
                    dot(x0,y0,2.2,silver)
                for i in range(5):
                    line([(sx*(42+i*7),sy*357),(sx*222,sy*(115+20*i))],rose,.6)
                # Thorned vines and nested, staggered rosette petals.
                vine=[(sx*(163+53*math.sin(3*t)),sy*(337-224*t)) for t in np.linspace(0,1,100)]
                line(vine,rose,2)
                for i in range(9,90,11):
                    x0,y0=vine[i]
                    polygon([(x0,y0),(x0-18*sx,y0-19*sy),vine[i+4]],rose)
                for cx,cy,radius in [(171,298,37),(210,243,21),(115,332,19)]:
                    for j in range(5):
                        pts=[]
                        for a in np.linspace(0,math.tau,128):
                            rr=radius*(1-.18*j)*(.91+.13*math.sin(5*a+j*2.8))
                            pts.append((sx*(cx+rr*math.cos(a)),sy*(cy+rr*math.sin(a))))
                        polygon(pts,'#7e203b' if j%2 else '#410f25',rose,1.2)
                star(209*sx,333*sy,17,silver)
            star(0,253*sx,23,silver)
            line([(0,148*sx),(0,234*sx)],rose,.8)
            for i in range(6):
                dot(0,sx*(164+13*i), 4 if i%2 else 2,rose)
        for angle in [-.58,.58]:
            orbit=[]
            for a in np.linspace(0,math.tau,200):
                u,v=156*math.cos(a),66*math.sin(a)
                orbit.append((u*math.cos(angle)-v*math.sin(angle),v*math.cos(angle)+u*math.sin(angle)))
            line(orbit,silver,.9)
            for x0,y0 in orbit[::20]:
                dot(x0,y0,3,rose)
        for radius in [103,109,136,139]:
            dot(0,0,radius,rose,1)
        for i in range(72):
            a=i*math.tau/72
            line([(r*math.cos(a),r*math.sin(a)) for r in (115,132 if i%6==0 else 123)],rose,1)
        dot(0,0,91,'#190819')
        dot(-9,4,73,rose)
        dot(14,-10,68,'#190819')
        star(5,0,41,silver)
        star(44,-35,12,rose)
        star(38,39,8,silver)

    art = art.resize(SIZE, Image.Resampling.LANCZOS)
    ink = np.asarray(art,np.float32)/255
    plate = art.convert('L')
    height = np.asarray(plate,np.float32)/255
    halo = np.asarray(plate.filter(ImageFilter.GaussianBlur(9)),np.float32)/255
    y,x = np.mgrid[-768:768,-512:512].astype(np.float32)/512
    r = np.hypot(x,y)
    grain = np.random.default_rng(85).standard_normal(r.shape,dtype=np.float32)
    angle = np.arctan2(y,x)
    slash = np.exp(-14*(.74*x+.67*y)**2)
    if cyber:
        brush = np.asarray(Image.fromarray(grain).resize((26,1536)).resize(SIZE))
        brush = np.clip(brush*2.1,-1,1)
        field = .043+.013*brush+.016*np.cos(5*x+2*y)+.006*grain
        band = 22*y+1.6*np.sin(6*x)+3*x
        chrome = .87+.10*np.tanh(5*np.sin(band))+.08*np.cos(2*band)+.04*brush
        achrome = np.minimum(.985, field + height*chrome + .033*halo)
        rgb = achrome[...,None]*np.array([.975,.986,1],np.float32)
        core = np.clip((.056-np.abs(x)-.72*np.abs(y))*150,0,1)
        rgb = rgb*(1-core[...,None]) + accent*(core+.24*np.exp(-r*20))[...,None]
        height = np.maximum(height,.075+.045*brush)
        slash = .63*slash+.25*height+.12*(brush+1)*.5
        angle = np.full_like(x,math.pi/2)
    elif candy:
        rgb = np.array([.14,.10,.40],np.float32)+(.16+.25*np.sin(2*y)+.19*r)[...,None]*accent
        rgb += (.35*np.exp(-3*r*r)+.18*halo)[...,None]
        rgb = rgb*(1-np.clip(ink.max(axis=2)*1.9,0,1))[...,None]+ink
    else:
        velvet = .035+.19*np.exp(-((r-1.25)*3)**2)+.23*np.exp(-r*5)+.015*grain
        rgb = .015+velvet[...,None]*accent
        rgb += ink*(.85+.18*np.cos(6*x+8*y)+.08*grain)[...,None]+.09*halo[...,None]
    dy,dx = np.gradient(np.asarray(plate.filter(ImageFilter.GaussianBlur(2)),np.float32))
    angle = np.where(np.hypot(dx,dy)>.6, np.arctan2(dy,dx), angle)
    relief = .5*height+.5*np.exp(-r*r*430)
    finish = np.stack([slash,relief,.5-.5*np.sin(angle),.5+.5*np.cos(angle)],axis=-1)
    return rgb.clip(0,1).astype(np.float32),finish.clip(0,1).astype(np.float32)


def generate_gilded_back(style, front_arr=None, *, accent_hex=None) -> tuple[np.ndarray, np.ndarray]:
    """Return float32 RGB and RGBA. The finish alpha is data, never opacity."""
    if style not in PALETTES:
        raise ValueError(f'Unknown gilded back style: {style}')
    accent = np.array(ImageColor.getrgb(accent_hex or PALETTES[style]),np.float32)/255
    if front_arr is not None and not accent_hex:
        sample = np.asarray(front_arr[::16,::16,:3],np.float32)
        if style == 'cyber-chrome':
            # Count luminous accents, not the much larger neutral titanium plate.
            red, green, blue = np.moveaxis(sample / (255 if sample.max() > 1 else 1), -1, 0)
            violet = np.minimum(red-green, blue-green)
            lime = np.minimum(green-blue, green-red+.10)
            votes = [np.where(signal > .14, signal, 0).mean() for signal in (violet,lime)]
            if max(votes) > .001:
                accent = np.array([.71,.29,1] if votes[0] > votes[1] else [.61,1,.08],np.float32)
        else:
            accent = accent*.84 + .16*sample.mean((0,1))/max(1,sample.max())
    if style in ('cyber-chrome', 'chibi-candy', 'otome-velvet'):
        return themed_back(style, accent)
    plate = engraving(style)
    height = np.asarray(plate,np.float32)/255
    halo = np.asarray(plate.filter(ImageFilter.GaussianBlur(10)),np.float32)/255
    y,x = np.mgrid[-768:768,-512:512].astype(np.float32)/512
    r = np.hypot(x,y)
    grain = np.random.default_rng(47).standard_normal(r.shape,dtype=np.float32)
    velvet = .025 + .125*np.exp(-((r-1.24)*2.7)**2) + .065*np.cos(12*x)*np.sin(9*y)**2*.35
    velvet += halo*.28 + .44*np.exp(-r*8) + grain*.009
    rgb = .017 + velvet[...,None]*accent
    dy,dx = np.gradient(height)
    foil = .83+.15*np.cos(9*x+6*y)+.08*np.cos(21*y-3*x)+.055*grain
    gold = np.array([1,.815,.49],np.float32)
    rgb += (height*foil)[...,None]*gold + (.36*(dx+dy)*height)[...,None]
    rgb += (.085*halo + np.exp(-r*42))[...,None]
    # Follow local engraved contours, using the dial tangent on flat sections.
    gy,gx = np.gradient(np.asarray(plate.filter(ImageFilter.GaussianBlur(2)),np.float32))
    angle = np.where(np.hypot(gx,gy)>.5, np.arctan2(gy,gx), np.arctan2(y,x))
    slash = np.exp(-19*(.72*x+.69*y)**2)
    relief = .5*height + .5*np.exp(-r*r*520)
    finish = np.stack([slash,relief,.5-.5*np.sin(angle),.5+.5*np.cos(angle)],axis=-1)
    return rgb.clip(0,1).astype(np.float32), finish.clip(0,1).astype(np.float32)


def render_gilded_back_arrays(style, width, height):
    """Array entry point used by the foil card compiler."""
    if (width, height) != SIZE:
        raise ValueError('The foil card texture size must be 1024 × 1536')
    return generate_gilded_back(style)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--style', choices=PALETTES, required=True)
    parser.add_argument('--out-dir', type=Path, required=True)
    parser.add_argument('--accent-hex')
    args = parser.parse_args()
    if args.accent_hex and not re.fullmatch('#[0-9a-fA-F]{6}',args.accent_hex):
        parser.error('Expected --accent-hex "#RRGGBB"')
    images = generate_gilded_back(args.style,accent_hex=args.accent_hex)
    args.out_dir.mkdir(parents=True,exist_ok=True)
    for name,data in zip(('reverse.png','finish.png'),images):
        Image.fromarray(np.rint(data*255).astype(np.uint8)).save(args.out_dir/name)
