#pragma once
// All entry points execute on the desktop UI thread.
int playEmbedded(HWND host,HANDLE input,HANDLE output,bool source,bool fullscreen);
bool desktopLoadPlayer(HWND host);
void desktopSurface(HWND host,HWND child);
void desktopFullscreen(HWND host,bool enable);
