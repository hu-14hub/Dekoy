#pragma once
// All three entry points execute on the desktop UI thread.
int playEmbedded(HWND host,HANDLE input,HANDLE output,bool source,bool fullscreen);
void desktopSurface(HWND host,HWND child);
void desktopFullscreen(HWND host,bool enable);
