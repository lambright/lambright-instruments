// Granular Looper - starting-point firmware for the Daisy Seed (libDaisy + DaisySP).
// UNTESTED: written to match the board's pin map. Build it with the Daisy toolchain (make; make program-dfu).
//
// Pin map (matches the netlist):   D0 LOOP switch, D1 STOP switch, D2/D3/D4 encoder A/B/push,
//   D5 REC LED, D6 PLAY LED, A0..A5 (D15..D20) = ACTIVITY, SHAPE, PITCH, SPACE, MIX, LEVEL knobs.
#include "daisy_seed.h"
#include "daisysp.h"
#include <cmath>
using namespace daisy;
using namespace daisysp;

DaisySeed hw;
Switch    swLoop, swStop;
Encoder   enc;
GPIO      ledRec, ledPlay;
ReverbSc  verb;

static const size_t LOOP_MAX = 48000 * 30;           // 30 s loop in external SDRAM
float DSY_SDRAM_BSS loopBuf[LOOP_MAX];
size_t loopLen = 0, ph = 0;
enum { EMPTY, REC, PLAY, OVER } st = EMPTY;
bool stopped = false, frozen = false;
int  mode = 0;                                       // 0 mosaic, 1 haze, 2 glide, 3 strum, 4 tunnel, 5 reverse, 6 arp
float knob[6];
uint32_t rng = 12345;
float rnd() { rng = rng * 1664525u + 1013904223u; return (rng >> 8) / 16777216.0f; }

struct Grain { bool on = false; float pos, inc, dinc; size_t age, len; float attack; int dir; };
Grain grains[24];
float grainCountdown = 0;
int   step = 0;
float frozenPos = 0;
const float SCALE[8] = {0, 2, 4, 7, 9, 12, 9, 7};
const float ARP[6]   = {0, 4, 7, 12, 7, 4};

void SpawnGrain(float rate)
{
    for (auto &g : grains) {
        if (g.on) continue;
        float semis = (knob[2] - 0.5f) * 48.0f;       // PITCH: +/- 24 semitones
        semis = roundf(semis);
        float lenS = fminf(0.7f, fmaxf(0.04f, 2.2f / rate));
        float start = rnd() * loopLen;
        g.dir = 1; g.dinc = 1.0f;
        switch (mode) {
        case 1: semis += (rnd() < 0.5f) ? 0 : ((rnd() < 0.5f) ? 12 : 7); lenS *= 2; break;
        case 2: { float sw = (rnd() < 0.5f ? 12.0f : -12.0f); g.dinc = powf(2.0f, sw / 12.0f / (lenS * 48000.0f)); } break;
        case 3: semis += SCALE[step++ & 7]; break;
        case 4: start = frozen ? frozenPos : (float)ph; break;
        case 5: g.dir = -1; break;
        case 6: semis += ARP[step++ % 6]; break;
        default: break;
        }
        if (frozen && mode != 4) start = frozenPos + rnd() * 2000.0f;
        g.pos = start; g.inc = powf(2.0f, semis / 12.0f); g.age = 0;
        g.len = (size_t)(lenS * 48000.0f); g.attack = 0.02f + 0.96f * knob[1]; g.on = true;
        return;
    }
}

float ReadLoop(float pos)
{
    while (pos >= loopLen) pos -= loopLen;
    while (pos < 0) pos += loopLen;
    size_t i0 = (size_t)pos, i1 = (i0 + 1 >= loopLen) ? 0 : i0 + 1; float f = pos - i0;
    return loopBuf[i0] * (1 - f) + loopBuf[i1] * f;
}

void AudioCallback(AudioHandle::InputBuffer in, AudioHandle::OutputBuffer out, size_t size)
{
    float rate = 1.0f + knob[0] * knob[0] * 39.0f;    // ACTIVITY: grains per second
    for (size_t n = 0; n < size; n++) {
        float x = in[0][n], loopOut = 0, g = 0;
        if (st == REC) { if (loopLen < LOOP_MAX) loopBuf[loopLen++] = x; else { st = PLAY; ph = 0; } }
        if ((st == PLAY || st == OVER) && loopLen > 0) {
            if (!stopped) {
                loopOut = loopBuf[ph];
                if (st == OVER) loopBuf[ph] = tanhf(loopBuf[ph] + 0.9f * x);
                if (++ph >= loopLen) ph = 0;
            }
        }
        if (loopLen > 1000 && st != REC) {            // grains need recorded material
            if ((grainCountdown -= 1.0f) <= 0) { SpawnGrain(rate); grainCountdown = (48000.0f / rate) * (0.6f + 0.8f * rnd()); }
            for (auto &gr : grains) {
                if (!gr.on) continue;
                float t = (float)gr.age / gr.len, w;
                if (t < gr.attack) { w = sinf(1.5708f * t / gr.attack); w *= w; }
                else { w = cosf(1.5708f * (t - gr.attack) / (1.0f - gr.attack)); w *= w; }
                g += ReadLoop(gr.pos) * w;
                gr.pos += gr.dir * gr.inc; gr.inc *= gr.dinc;
                if (++gr.age >= gr.len) gr.on = false;
            }
            g *= 0.8f;
        }
        float wet = loopOut * 0.8f + g * knob[4] * 1.5f;
        float rl, rr; verb.Process(wet, wet, &rl, &rr);
        float y = x * (1.0f - 0.7f * knob[4]) + wet + 0.5f * knob[3] * (rl + rr);
        y = tanhf(y) * (0.2f + 1.3f * knob[5]);
        out[0][n] = y; out[1][n] = y;
    }
}

int main()
{
    hw.Configure(); hw.Init(); hw.SetAudioBlockSize(48);
    AdcChannelConfig adc[6];
    for (int i = 0; i < 6; i++) adc[i].InitSingle(hw.GetPin(15 + i));
    hw.adc.Init(adc, 6); hw.adc.Start();
    swLoop.Init(hw.GetPin(0), 1000); swStop.Init(hw.GetPin(1), 1000);
    enc.Init(hw.GetPin(2), hw.GetPin(3), hw.GetPin(4), 1000);
    ledRec.Init(hw.GetPin(5), GPIO::Mode::OUTPUT); ledPlay.Init(hw.GetPin(6), GPIO::Mode::OUTPUT);
    verb.Init(48000); verb.SetFeedback(0.85f); verb.SetLpFreq(9000.0f);
    hw.StartAudio(AudioCallback);
    while (1) {
        for (int i = 0; i < 6; i++) knob[i] = hw.adc.GetFloat(i);
        swLoop.Debounce(); swStop.Debounce(); enc.Debounce();
        if (swLoop.RisingEdge()) {
            if (stopped) { stopped = false; ph = 0; }
            else if (st == EMPTY) { loopLen = 0; st = REC; }
            else if (st == REC && loopLen > 1000) { ph = 0; st = PLAY; }
            else if (st == PLAY) st = OVER; else if (st == OVER) st = PLAY;
        }
        if (swStop.FallingEdge() && swStop.TimeHeldMs() < 1500) { if (st == PLAY || st == OVER) stopped = !stopped; }
        if (swStop.Pressed() && swStop.TimeHeldMs() > 1500) { st = EMPTY; loopLen = 0; stopped = false; }   // hold = clear
        mode = (mode + enc.Increment() + 7) % 7;
        if (enc.RisingEdge()) { frozen = !frozen; frozenPos = (float)ph; }
        ledRec.Write(st == REC || st == OVER);
        ledPlay.Write((st == PLAY || st == OVER) && !stopped);
        System::Delay(1);
    }
}
