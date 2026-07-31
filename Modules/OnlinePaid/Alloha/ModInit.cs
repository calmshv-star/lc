using Microsoft.AspNetCore.Http;
using Newtonsoft.Json.Linq;
using Shared.Models.Base;
using Shared.Models.Events;
using Shared.Models.Module;
using Shared.Models.Module.Interfaces;
using Shared.Services;
using System;
using System.Collections.Generic;
using Shared;

namespace Alloha;

public class ModInit : IModuleLoaded, IModuleOnline, IModuleOnlineSpider
{
    public static ModuleConf conf;

    public List<ModuleOnlineItem> Invoke(HttpContext httpContext, RequestModel requestInfo, string host, OnlineEventsModel args)
    {
        var online = new List<ModuleOnlineItem>()
        {
            new(conf)
        };

        if (CoreInit.conf.disableEng == false && IsEnglishLanguage(args.original_language))
            online.Add(new(conf, plugin: "showyeng", name: "ShowyENG"));

        return online;
    }

    public List<ModuleOnlineSpiderItem> Spider(HttpContext httpContext, RequestModel requestInfo, string host, OnlineSpiderModel args)
    {
        return new List<ModuleOnlineSpiderItem>()
        {
            new(conf, "alloha-search")
        };
    }

    public void Loaded(InitspaceModel baseconf)
    {
        CoreInit.conf.online.with_search.Add("alloha");
        CoreInit.conf.online.with_search.Add("showyeng");

        updateConf();
        EventListener.UpdateInitFile += updateConf;
        EventListener.OnlineApiQuality += onlineApiQuality;
    }

    public void Dispose()
    {
        EventListener.UpdateInitFile -= updateConf;
        EventListener.OnlineApiQuality -= onlineApiQuality;
    }

    void updateConf()
    {
        conf = ModuleInvoke.Init("Alloha", new ModuleConf("Alloha", "https://apbugall.org/v2", "https://torso-as.stloadi.live", "", "", true, true)
        {
            displayindex = 325,
            httpversion = 2,
            rch_access = "apk,cors,web",
            stream_access = "apk,cors,web",
            reserve = true
        });
    }

    string onlineApiQuality(EventOnlineApiQuality e)
    {
        bool m4s = conf.m4s;

        if (e.balanser is "alloha" or "showyeng" && e.kitconf != null && e.kitconf.TryGetValue("Alloha", out JToken kit))
        {
            if (kit["m4s"] != null)
                m4s = kit.Value<bool>("m4s");
        }

        return e.balanser switch
        {
            "alloha" or "showyeng" => (m4s ? " ~ 2160p" : " ~ 1080p"),
            _ => null
        };
    }

    static bool IsEnglishLanguage(string originalLanguage)
    {
        if (string.IsNullOrWhiteSpace(originalLanguage))
            return false;

        string language = originalLanguage.Split('|', 2)[0].Trim();
        return language.Equals("en", StringComparison.OrdinalIgnoreCase);
    }
}
