#pragma once
// Keep the local Node service and its descendants in a job, even on abnormal shell exit.
struct Handle {
    HANDLE h=nullptr;
    void reset(){
        if (h && h!=INVALID_HANDLE_VALUE) CloseHandle(h);
        h=nullptr;
    }
    ~Handle(){ reset(); }
};
struct Server {
    Handle job,process,output,input;
    ULONGLONG started=0;
    bool ready=false;
    bool launch(const fs::path& root) {
#ifdef DEKOY_PACKAGED
        const auto executable=root/L"runtime"/L"node.exe";
        const auto node=executable.c_str();
#else
        wchar_t node[32768]{};
        DWORD n=SearchPathW(_wgetenv(L"PATH"),L"node.exe",nullptr,std::size(node),node,nullptr);
        if (!n || n>=std::size(node)) return false;
#endif
        // Relaunch only after playback has released both pipe handles.
        job.reset();
        process.reset();
        input.reset();
        output.reset();
        ready=false;
        job.h=CreateJobObjectW(nullptr,nullptr);
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION info{};
        info.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if (!SetInformationJobObject(job.h,JobObjectExtendedLimitInformation,&info,sizeof(info))) return false;
        SECURITY_ATTRIBUTES sa{sizeof(sa),nullptr,TRUE};
        Handle write,empty,read;
        if (!CreatePipe(&read.h,&input.h,&sa,131072) ||
            !SetHandleInformation(input.h,HANDLE_FLAG_INHERIT,0)) return false;
        if (!CreatePipe(&output.h,&write.h,&sa,131072) ||
            !SetHandleInformation(output.h,HANDLE_FLAG_INHERIT,0)) return false;
        empty.h=CreateFileW(L"NUL",GENERIC_READ|GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE,
                            &sa,OPEN_EXISTING,0,nullptr);
        STARTUPINFOW si{};
        si.cb=sizeof(si);
        si.dwFlags=STARTF_USESTDHANDLES;
        si.hStdInput=read.h;
        si.hStdError=empty.h;
        si.hStdOutput=write.h;
        PROCESS_INFORMATION pi{};
        std::wstring command=L"\""+std::wstring(node)+L"\" serve.cjs --desktop --embedded";
        if (!CreateProcessW(node,command.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW|CREATE_SUSPENDED,
                            nullptr,root.c_str(),&si,&pi)) return false;
        process.h=pi.hProcess;
        Handle thread{pi.hThread};
        if (!AssignProcessToJobObject(job.h,process.h) || ResumeThread(thread.h)==DWORD(-1)) {
            TerminateProcess(process.h,1);
            return false;
        }
        started=GetTickCount64();
        return true;
    }
    bool running(){
        if (WaitForSingleObject(process.h,0)!=WAIT_TIMEOUT) return false;
        if (ready) return true;
        DWORD available{};
        if (!PeekNamedPipe(output.h,nullptr,0,nullptr,&available,nullptr)) return false;
        if (available<6) return GetTickCount64()-started<15000;
        char buf[6];
        DWORD got{};
        ready=ReadFile(output.h,buf,sizeof(buf),&got,nullptr) && got==6 && std::string_view(buf,6)=="READY\n";
        return ready;
    }
};
