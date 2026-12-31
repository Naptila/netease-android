/**
 * NetEase iOS Multi-Game & Multi-Channel Switcher + Universal MPay QR Login (Shadowrocket)
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * Features:
 *   A. Multi-game control panel (built-in Safari UI, per-game independent mode & credentials):
 *      - Official modes (all configured games):
 *        1. ios           - 网易官服iOS (原生 iOS 透传，默认)
 *        2. official      - 网易官服安卓 (ios -> ad)
 *      - Third-party Android channel modes (per-game config in `GAMES[gameId].channels`):
 *        3. 4399com       - 4399 渠道服 (Safari OAuth + refresh_token)
 *        4. bilibili_sdk  - B站渠道服 (扫码登录 + auto.login 自动续期)
 *        5. huawei        - 华为渠道服 (扫码/本机网页登录 + ST 实时签发 gameAuthSign)
 *        6. honor_sdk     - 荣耀渠道服 (扫码/本机网页登录 + configLogin / ST 续期)
 *        7. nearme_vivo   - VIVO 渠道服 (扫码/网页登录 + 小号选择)
 *        8. oppo          - OPPO 渠道服 (扫码/网页登录 + 小号选择)
 *        9. myapp         - 应用宝（微信）渠道服 (微信扫码 + refresh_token 续期)
 *       10. myapp_qq      - 应用宝（QQ）渠道服 (QQ 扫码/一键授权)
 *       11. uc_platform   - 九游渠道服 (短信登录 + serviceTicket 续期 + 小号切换)
 *       12. kuaishou_new  - 快手渠道服 (Safari 网页授权 + 自动续期)
 *       13. m233          - 233 乐园渠道服 (控制台短信验证码登录 + 双 Token 自动续期)
 *   B. Zero-Official-Account QR Auto-Bridge:
 *      - Active automatically for any game whose current mode is a logged-in third-party channel;
 *        automatically disabled in `official` and `ios` modes (normal QR scan).
 *   C. Universal NetEase iOS MPay QR Login:
 *      - Forces native MPay QR login (`cv=c3.15.0`) for all NetEase games, with an optional
 *        persistent QR account toggle (`qrRemember`) in the control panel.
 *
 * Safari Panel URL:
 *   https://mgbsdk.matrix.netease.com/netease-panel
 *
 * MitM Hostnames (10):
 *   mgbsdk.matrix.netease.com, mgb-g37.unisdk.netease.com, service.mkey.163.com, m.4399api.com, joint.vivo.com.cn, muc.heytap.com, safe.heytap.com, id.heytap.com, titan.heytap.com, open.kuaishou.com
 *
 * Shadowrocket Script Rules (bind BOTH `http-request` and `http-response`, both `requires-body=1`, `timeout=20`):
 *   Pattern:
 *     ^https://(?:mgbsdk\.matrix\.netease\.com/(?:[a-z0-9_]+/sdk/uni_sauth|netease-panel(?:/.*)?)|mgb-[a-z0-9_]+\.unisdk\.netease\.com/[a-z0-9_]+/sdk/uni_sauth|service\.mkey\.163\.com/mpay/(?:games/[^/]+/(?:login_methods|config)|api/qrcode/(?:create_login|query)|api/users/(?:login/qrcode/exchange_token|.*))|m\.4399api\.com/openapi/oauth-callback\.html|joint\.vivo\.com\.cn/game-subaccount-login|open\.kuaishou\.com/oauth2/(?:authorize|web/api/(?:grant|redirect))|(?:muc|safe|id|titan)\.heytap\.com/(?!.*\.(?:js|css|png|jpg|jpeg|gif|webp|svg|ico|woff2?|ttf|eot|map|mp4|webm)(?:\?|$)).*)(?:\?.*)?$
 */
(() => {
    "use strict";

    const DEBUG = true;
    const STATE_KEY = "netease_ios_all_channels";
    const SAUTH_PLAN_PREFIX = "netease_ios_all_channels_plan_";
    const SAUTH_PLAN_TTL_MS = 30000;
    const OPPO_BRIDGE_SLOT_KEY = "netease_ios_all_channels_oppo_bridge";
    const PANEL_PATH = "/netease-panel";
    const PANEL_BASE = "https://mgbsdk.matrix.netease.com" + PANEL_PATH;
    const DEFAULT_GAME_ID = "ma75";
    const SCRIPT_VERSION = "2.2.1";
    const PLATFORM_ID = "shadowrocket";
    const PLATFORM_LABEL = "Shadowrocket";
    const VERSION_CHECK_ENDPOINTS = [
        {
            label: "GitHub API",
            url: "https://api.github.com/repos/Naptila/netease-android/contents/version.json?ref=main",
            headers: {
                Accept: "application/vnd.github.raw+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "netease-android/" + SCRIPT_VERSION,
            },
        },
        {
            label: "dl.naptila.cc",
            url: "https://dl.naptila.cc/netease/version.json",
            headers: { Accept: "application/json", "Cache-Control": "no-cache" },
        },
        {
            label: "GitHub Raw",
            url: "https://raw.githubusercontent.com/Naptila/netease-android/main/version.json",
            headers: { Accept: "application/json", "Cache-Control": "no-cache" },
        },
    ];
    const UPDATE_CHECK_TTL_MS = 6 * 60 * 60 * 1000;

    const CHANNEL_COMMON = {
        m4399: {
            channel: "4399com",
            oauthApi: "https://m.4399api.com/openapiv2/oauth.html",
            refreshApi: "https://m.4399api.com/openapiv2/oauth-getinfobyrefresh.html",
            ua: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36",
        },
        bilibili: {
            channel: "bilibili_sdk",
            qrGenUrl: "https://wpg-api.biligame.com/api/pcg/qrcode/login/generate",
            qrPollUrl: "https://wpg-api.biligame.com/api/pcg/qrcode/login/status/poll",
            autoLoginUrl: "https://wpg-api.biligame.com/api/pcg/auto.login",
        },
        huawei: {
            channel: "huawei",
            qrHost: "https://id1.cloud.huawei.com",
            asHost: "https://setting1.hicloud.com",
            oauthHost: "https://oauth-login.platform.hicloud.com",
            gameApi: "https://jgw-drcn.jos.dbankcloud.cn/gameservice/api/gbClientApi",
            ver: "53000",
            ua: "com.huawei.hwid/5.3.0.312 (Linux; Android 12; SM-G9910) RestClient/5.3.0.312",
        },
        honor: {
            channel: "honor_sdk",
            accountAppId: "com.hihonor.id",
            accountVer: "9.0.2.351",
            ifaceVer: "60101",
            gameCenterApi: "https://gamecenter-api-drcn.hispace.hihonorcloud.com",
            apkVer: 20014303,
            apkVerName: "2.0.14.301",
            coreVer: 80014303,
            areaId: "1",
            chId: "HONOR_01",
            amsPkg: "com.hihonor.gameassistant.gameservice",
            sites: {
                "1": ["hnid-drcn.cloud.hihonor.com", "hnid-drcn.platform.hihonorcloud.com", "login.platform.hihonorcloud.com"],
                "5": ["hnid-dra.cloud.hihonor.com", "hnid-dra.platform.hihonorcloud.com", "hnoauth-login-dra.cloud.hihonor.com"],
                "7": ["hnid-dre.cloud.hihonor.com", "hnid-dre.platform.hihonorcloud.com", "hnoauth-login-dre.cloud.hihonor.com"],
                "8": ["hnid-drru.cloud.hihonor.com", "hnid-drru.platform.hihonorcloud.com", "hnoauth-login-drru.cloud.hihonor.com"],
            },
        },
        vivo: {
            channel: "nearme_vivo",
            loginUrl: "https://passport.vivo.com.cn/#/login?client_id=67&redirect_uri=https%3A%2F%2Fjoint.vivo.com.cn%2Fgame-subaccount-login%3Ffrom%3Dlogin&cha=1",
            getBaseUrl: "https://joint.vivo.com.cn/h5/union/get",
            useUrl: "https://joint.vivo.com.cn/h5/union/use",
            ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/105.0.0.0 Safari/537.36 Edg/105.0.1343.27",
        },
        oppo: {
            channel: "oppo",
            loginUrl: "https://muc.heytap.com/account-external-sdk/login",
            webviewUa:
                "Mozilla/5.0 (Linux; Android 12.0.0; MI=8 Build/V417IR; wv) " +
                "AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/101.0.4951.61 " +
                "Safari/537.36 DayNight/0 ColorOSVersion/ language/zh languageTag/zh-CN " +
                "locale/zh_CN timeZone/Asia/Shanghai model/MI appPackageName/com.heytap.htms " +
                "appVersion/2012701 foldMode/ largeScreen/false displayWidth/1600 displayHeight/864 " +
                "realScreenWidth/1600 realScreenHeight/900 navHeight/72 isThird/1 X-BusinessSystem/other " +
                "hardwareType/Mobile isMagicWindow/0 isTalkBackState/0 JSBridge/2 ClientType/UserCenter " +
                "usercenter/2.1.27_efe796d_250819_outgoing_dom_f91d222_250808 WebFitMethod/1 switchHost/1 " +
                "localstorageEncrypt/1 deepThemeColor/rgba(0,189,19,1.0) themeColor/rgba(0,189,19,1.0) " +
                "isPanel/0 regionCode/CN Business/account",
            pkgAccountSdk: "com.oplus.account.open.sdk",
            pkgHost: "com.heytap.htms",
            appVersion: 2012701,
            appVersionStr: "2012701",
            bizk: "3cd48b0c781835478b0a1783a9eff0c9",
            bizkSecret: "6CyfIPKEDKF0RIR3fdtFsQ==",
            bizAppKey: "cd73441423364d90a6ac6fe2bc727542",
            appId: "31288517",
            pkgNameSign: "00e7ec6745698936072925f64fc2a3e8",
            openAccountBase: "https://uc-client-cn.heytapmobi.com",
            authVerifyBase: "https://client-uc.heytapmobi.com",
            gameSdkBase: "https://isdk.heytapmobi.com",
            sign2Oak: "a78b923440df20ce",
            sign2Salt: "a31cfccd172003e00f5ac59c95387a3b",
            rsaBlobStoreNew:
                "STORENEW" +
                "MIICeAIBADANBgkqhkiG9w0BAQEFAASCAmIwggJeAgEAAoGBANYFY/UJGSzhIhpx6YM5KJ9yRHc7YeURxzb9tDvJvMfENHlnP3DtVkOIjERbpsSd76fjtZnMWY60TpGLGyrNkvuV40L15JQhHAo9yURpPQoI0eg3SLFmTEI/MUiPRCwfwYf2deqKKlsmMSysYYHX9JiGzQuWiYZaawxprSuiqDGvAgMBAAECgYEAtQ0QV00gGABISljNMy5aeDBBTSBWG2OjxJhxLRbndZM81OsMFysgC7dq+bUS6ke1YrDWgsoFhRxxTtx/2gDYciGp/c/h0Td5pGw7T9W6zo2xWI5oh1WyTnn0Xj17O9CmOk4fFDpJ6bapL+fyDy7gkEUChJ9+p66WSAlsfUhJ2TECQQD5sFWMGE2IiEuz4fIPaDrNSTHeFQQr/ZpZ7VzB2tcG7GyZRx5YORbZmX1jR7l3H4F98MgqCGs88w6FKnCpxDK3AkEA225CphAcfyiH0ShlZxEXBgIYt3V8nQuc/g2KJtiV6eeFkxmOMHbVTPGkARvt5VoPYEjwPTg43oqTDJVtlWagyQJBAOvEeJLno9aHNExvznyD4/pR4hec6qqLNgMyIYMfHCl6d3UodVvC1HO1/nMPl+4GvuRnxuoBtxj/PTe7AlUbYPMCQQDOkf4sVv58tqslO+I6JNyHy3F5RCELtuMUR6rG5x46FLqqwGQbO8ORq+m5IZHTV/Uhr4h6GXNwDQRh1EpVW0gBAkAp/v3tPI1riz6UuG0I6uf5er26yl5evPyPrjrD299L4Qy/1EIunayC7JYcSGlR01+EDYYgwUkec+QgrRC/NstV",
        },
        myapp: {
            channel: "myapp",
            sigMagic: "5C2F##3[6$^(68#%#D3E96;]35q#FB46",
            qqCodeKey: "yyb@cloud_game:CQ8FA#",
            qqUa: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
        },
        uc: {
            channel: "uc_platform",
            appId: "17",
            clientSdkVer: "9.8.1.4",
            initRsaVer: 1,
            initRsaPubKeyB64:
                "MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAKjnX9Dkb4gVT2PbXg9QLPUS" +
                "moOQndKra4wfGwub16R/zjdqLJgDo6DisetD4diIw/1gjdSU+6nCEaiK" +
                "+5a9F/8CAwEAAQ==",
            hostMap: {
                "unifiedAccount.sendSmsCode": "sdk-account.9game.cn",
                "unifiedAccount.loginBySmsCode": "sdk-account.9game.cn",
            },
            defaultHost: "sdk.9game.cn",
        },
        kuaishou: {
            channel: "kuaishou_new",
            oauthAuthorizeUrl: "https://open.kuaishou.com/oauth2/authorize",
            gameApiHost: "https://game-channel.gamed.kuaishou.com",
            pathGameLogin: "/game/login?platform=ks",
            pathRefreshToken: "/game/refresh_token",
            pathUserInfo: "/game/user_info",
            defaultAllinSdkVersion: "1.22.0",
            defaultKwaiSdkVersion: "1.5.0.465-full",
            defaultSdkVersion: "1.5.0.465",
            defaultAppChannel: "kuaishou_new",
            defaultScope: "user_info",
        },
        m233: {
            channel: "m233",
            defaultLoginChannel: "233leyuan",
            defaultAppChannel: "allysdk.233leyuan",
            appApiBaseUrl: "https://api.233lyly.com",
            pathAppSendSms: "/auth/v1/sms/phone/login/with/length",
            pathAppPhoneLogin: "/auth/v1/phone/login",
            pathAppTokenRenew: "/auth/v1/double/token/renew",
            pathCaptchaCreate: "/verification/captcha/create",
            pathCaptchaVerify: "/verification/captcha/verify",
            captchaBizCode: "ly_login_1wd65k6j",
            captchaType: "blockPuzzle",
            appVersionCode: "4918769",
            ssoBaseUrl: "https://sso.233lyly.com",
            pathEmpowerCheck: "/sso/sdk/empower/v2/check",
            pathEmpowerToken: "/sso/sdk/empower/v2/auth/token",
            combineBaseUrl: "https://combine.233lyly.com/",
            pathSsoCheck: "combine/auth/v2/account/sso/check",
            pathAccountCheck: "combine/auth/v2/account/check",
            defaultMpgSdkVersion: "30222",
            defaultCpId: "168061",
            defaultVersionName: "1.0.0",
            defaultVersionCode: 100,
            edVersion: "AO",
        },
    };

    const GAMES = {
        ma75: {
            name: "光·遇",
            sign_key: "lM8jwFDFbrbKABNJr3IAKZHyavfDQfHu",
            app_scheme: "com.netease.mpay.2jfepsztqu7vc0fg",
            disable_select_platform: true,
            channels: {
                "4399com": {
                    game_key: "114816",
                    package_name: "com.netease.sky.m4399",
                    sdk_version: "3.16.0",
                    game_version: "0.14.0",
                    game_version_code: 140,
                },
                bilibili_sdk: {
                    bili_game_id: "833",
                    app_key: "h9Ejat5tFh81cq8",
                    sdk_version: "5.9.6",
                },
                huawei: {
                    app_id: "100685413",
                    cp_id: "900086000000106632",
                    package_name: "com.netease.sky.huawei",
                    sdk_version: "6.1.0.301",
                },
                honor_sdk: {
                    app_id: "104450825",
                    cp_id: "109999802650",
                    package_name: "com.netease.sky.honor",
                    sdk_version: "2.0.17.301",
                },
                nearme_vivo: {
                    package_name: "com.netease.sky.vivo",
                    sdk_version: "4.7.2.0",
                },
                myapp: {
                    wx_app_id: "wx365db603f56bf4da",
                    offer_id: "1109425751",
                    sdk_version: "2.2.2",
                },
                uc_platform: {
                    uc_game_id: 918836,
                    version_code: 412659,
                    version_name: "0.16.5",
                    sdk_version: "9.7.12.0",
                },
                m233: {
                    app_key: "168061442297",
                    cp_id: "168061",
                    login_channel: "233leyuan",
                    app_channel: "allysdk.233leyuan",
                    package_name: "com.netease.sky.meta",
                    version_name: "0.17.0",
                    version_code: 431999,
                    mpg_sdk_version: "30222",
                    sdk_version: "3.2.22",
                },
            },
        },
        g66: {
            name: "明日之后",
            sign_key: "-BQb6RCHHhYI1ADS6pJigOehE-sITVya",
            app_scheme: "com.netease.mpay.rkga1gfecirghixi",
            inject_platform_prop: true,
            channels: {
                "4399com": {
                    game_key: "114816",
                    package_name: "com.netease.mrzh.m4399",
                    sdk_version: "3.14.4",
                },
                huawei: {
                    app_id: "100245697",
                    cp_id: "900086000000106632",
                    package_name: "com.netease.mrzh.huawei",
                    sdk_version: "6.1.0.301",
                },
                honor_sdk: {
                    app_id: "104451293",
                    cp_id: "109999802650",
                    package_name: "com.netease.mrzh.honor",
                    sdk_version: "2.0.15.301",
                },
                nearme_vivo: {
                    package_name: "com.netease.mrzh.vivo",
                    sdk_version: "4.9.1.0",
                },
                oppo: {
                    package_name: "com.netease.mrzh.nearme.gamecenter",
                    sdk_version: "6070105",
                },
                myapp: {
                    wx_app_id: "wx0e002353baf972cb",
                    offer_id: "1106958946",
                    sdk_version: "2.2.2",
                },
                uc_platform: {
                    uc_game_id: 833255,
                    login_channel: "uc_platform",
                    app_channel: "allysdk.uc_platform",
                    version_code: 766,
                    version_name: "5.0.766",
                    sdk_version: "9.7.8.0",
                },
            },
        },
        h55: {
            name: "第五人格",
            sign_key: "SvShWXDcmogbZJoU3YWe3Su3Ci-mCRcw",
            app_scheme: "com.netease.id5",
            inject_platform_prop: true,
            channels: {
                "4399com": {
                    game_key: "114816",
                    package_name: "com.netease.dwrg.m4399",
                    sdk_version: "3.16.0",
                },
                bilibili_sdk: {
                    bili_game_id: "301",
                    app_key: "h9Ejat5tFh81cq8",
                    sdk_version: "5.9.6",
                },
                huawei: {
                    app_id: "100129243",
                    cp_id: "900086000000106632",
                    package_name: "com.netease.dwrg.huawei",
                    sdk_version: "6.1.0.301",
                },
                honor_sdk: {
                    app_id: "104450525",
                    cp_id: "109999802650",
                    package_name: "com.netease.dwrg.honor",
                    sdk_version: "2.0.14.301",
                },
                nearme_vivo: {
                    package_name: "com.netease.dwrg5.vivo",
                    sdk_version: "4.7.2.0",
                },
                oppo: {
                    package_name: "com.netease.dwrg.nearme.gamecenter",
                    sdk_version: "6070105",
                },
                myapp: {
                    wx_app_id: "wxc88a4fdf253cb98c",
                    offer_id: "1106682786",
                    sdk_version: "2.2.2",
                },
                uc_platform: {
                    uc_game_id: 800051,
                    version_code: 262401653,
                    version_name: "2026.0828.1653",
                    sdk_version: "9.7.10.0",
                },
            },
        },
        g37: {
            name: "阴阳师",
            sign_key: "67NZ2Sw4p_QHNoSi1XTm7fJSb0-fpQVf",
            app_scheme: "com.netease.onmyoji",
            use_simulator_bridge: true,
            qr_code_params: {
                cv: "a5.21.0",
                app_channel: "netease.mumumnqmacos_cps_dev",
                qrcode_channel_type: "3",
            },
            channels: {
                "4399com": {
                    game_key: "114816",
                    package_name: "com.netease.onmyoji.m4399",
                    sdk_version: "3.12.2",
                },
                bilibili_sdk: {
                    bili_game_id: "166",
                    app_key: "8dd76735d22d4191b4eefdc3152f79ac",
                    sdk_version: "5.9.6",
                },
                huawei: {
                    app_id: "10531189",
                    cp_id: "900086000000106632",
                    package_name: "com.netease.onmyoji.huawei",
                    sdk_version: "6.1.0.301",
                    extra_sdk_info: true,
                },
                honor_sdk: {
                    app_id: "104451104",
                    cp_id: "109999802650",
                    package_name: "com.netease.onmyoji.honor",
                    sdk_version: "2.0.14.301",
                },
                nearme_vivo: {
                    package_name: "com.netease.onmyoji.vivo",
                    sdk_version: "4.7.2.0",
                },
                oppo: {
                    package_name: "com.netease.onmyoji.nearme.gamecenter",
                    sdk_version: "6070105",
                },
                myapp: {
                    wx_app_id: "wx29b9e58996008b84",
                    offer_id: "1105545164",
                    sdk_version: "2.2.2",
                },
            },
        },
        u5: {
            name: "蛋仔派对",
            sign_key: "AFhte0-UFSsBUxO3yaM747mxyQHGiG06",
            app_scheme: "com.netease.mpay.kkgdif1xbdak0jbe",
            inject_platform_prop: true,
            channels: {
                "4399com": {
                    game_key: "114816",
                    package_name: "com.netease.party.m4399",
                    sdk_version: "3.14.4",
                },
                huawei: {
                    app_id: "103596439",
                    cp_id: "900086000000106632",
                    package_name: "com.netease.party.huawei",
                    sdk_version: "6.1.0.301",
                },
                honor_sdk: {
                    app_id: "104450728",
                    cp_id: "109999802650",
                    package_name: "com.netease.party.honor",
                    sdk_version: "2.0.17.301",
                },
                nearme_vivo: {
                    package_name: "com.netease.party.vivo",
                    sdk_version: "4.7.2.0",
                },
                oppo: {
                    package_name: "com.netease.party.nearme.gamecenter",
                    sdk_version: "6070105",
                },
                myapp: {
                    wx_app_id: "wx7869269b36f12fb3",
                    offer_id: "1112051453",
                    sdk_version: "2.2.2",
                },
                kuaishou_new: {
                    app_id: "ks700309745414378879",
                    package_name: "com.netease.party.kuaishou",
                    sdk_version: "1.5.0.465",
                },
                m233: {
                    app_key: "1239037058",
                    cp_id: "168061",
                    login_channel: "233leyuan",
                    app_channel: "233leyuan",
                    package_name: "com.netease.party.meta",
                    version_name: "1.0.313",
                    version_code: 313,
                    mpg_sdk_version: "30218",
                    sdk_version: "3.2.18",
                },
            },
        },
        ma78: {
            name: "实况足球",
            sign_key: "QFfWa20Aj-kErIZJULkRbVIvgfSme676",
            app_scheme: "com.netease.mpay.ju9uxziadyhvbotf",
            inject_platform_prop: true,
            qr_code_params: {
                cv: "a5.21.0",
                app_channel: "netease.mumumnqmacos_cps_dev",
                qrcode_channel_type: "3",
            },
            channels: {
                huawei: {
                    app_id: "100190221",
                    cp_id: "900086000000106632",
                    package_name: "com.netease.pes.huawei",
                    sdk_version: "6.13.0.300",
                    openid_auth: true,
                },
                honor_sdk: {
                    app_id: "104451084",
                    cp_id: "109999802650",
                    package_name: "com.netease.pes.honor",
                    sdk_version: "2.0.17.301",
                },
                nearme_vivo: {
                    package_name: "com.netease.pes.vivo",
                    sdk_version: "4.7.2.0",
                },
                uc_platform: {
                    uc_game_id: 546815,
                    version_code: 311010002,
                    version_name: "11.1.0",
                    sdk_version: "9.7.12.0",
                },
            },
        },
    };

    const MODES = [
        { id: "ios", name: "网易官服iOS", shortName: "官服 iOS", desc: "原生 iOS 登录", auth: "none" },
        { id: "official", name: "网易官服安卓", shortName: "官服安卓", desc: "官服安卓登录，支持原生扫码登录", auth: "none" },
        { id: "4399com", name: "4399 渠道服", shortName: "4399", desc: "Safari 网页授权", auth: "redirect" },
        { id: "bilibili_sdk", name: "B 站渠道服", shortName: "B站", desc: "B站 App 扫码登录", auth: "qr" },
        { id: "huawei", name: "华为渠道服", shortName: "华为", desc: "扫码或网页登录华为账号", auth: "qr_web" },
        { id: "honor_sdk", name: "荣耀渠道服", shortName: "荣耀", desc: "扫码或网页登录荣耀账号", auth: "qr_web" },
        { id: "nearme_vivo", name: "VIVO 渠道服", shortName: "VIVO", desc: "扫码或网页登录 VIVO 账号 · 支持切换小号", auth: "redirect" },
        { id: "oppo", name: "OPPO 渠道服", shortName: "OPPO", desc: "扫码或网页登录 OPPO 欢太账号 · 支持切换小号", auth: "redirect" },
        { id: "myapp", name: "应用宝（微信）", shortName: "微信", desc: "微信扫码授权", auth: "qr_img" },
        { id: "myapp_qq", name: "应用宝（QQ）", shortName: "QQ", desc: "QQ 扫码或本机 QQ 授权", auth: "qr_web" },
        { id: "uc_platform", name: "九游渠道服", shortName: "九游", desc: "手机号短信验证码登录 · 支持切换小号", auth: "sms" },
        { id: "kuaishou_new", name: "快手渠道服", shortName: "快手", desc: "Safari 网页授权登录", auth: "redirect" },
        { id: "m233", name: "233 乐园渠道服", shortName: "233乐园", desc: "手机号短信验证码登录", auth: "sms" },
    ];

    const MPAY_QR_CV = "c3.15.0";
    const BRIDGE_UID = "9900112233445566";
    const BRIDGE_TOKEN = "netease_qr_bridge_token";
    const BRIDGE_CODE_PREFIX = "netease_qr_bridge_";

    const SAUTH_RE = /^https:\/\/(?:mgbsdk\.matrix\.netease\.com|mgb-[a-z0-9_]+\.unisdk\.netease\.com)(\/([a-z0-9_]+)\/sdk\/uni_sauth)(\?[^#]*)?$/;
    const PANEL_RE = /^https:\/\/mgbsdk\.matrix\.netease\.com\/netease-panel(\/[^?#]*)?(?:\?([^#]*))?$/;
    const UC_RECHECK_CB_RE = /^https?:\/\/mikasa\.ackerman\/login\/onRecheckSuccess(?:\?([^#]*))?$/i;
    const M4399_CB_RE = /^https:\/\/m\.4399api\.com\/openapi\/oauth-callback\.html(?:\?([^#]*))?$/;
    const VIVO_CB_RE = /^https:\/\/joint\.vivo\.com\.cn\/game-subaccount-login(?:\?([^#]*))?$/;
    const OPPO_BRIDGE_RE = /^https:\/\/muc\.heytap\.com\/__oppo_bridge(\/[^?#]*)(?:\?([^#]*))?$/i;
    const OPPO_WEB_RE = /^https:\/\/(?:muc|safe|id|titan)\.heytap\.com(\/[^?#]*)(?:\?([^#]*))?$/i;
    const OPPO_STATIC_RE = /\.(?:js|css|png|jpg|jpeg|gif|webp|svg|ico|woff2?|ttf|eot|map|json|mp4|webm)(?:\?|$)/i;
    const KUAISHOU_OAUTH_RE = /^https:\/\/open\.kuaishou\.com\/oauth2\/(?:authorize|web\/api\/(?:grant|redirect))(?:\?[^#]*)?$/i;
    const MPAY_LOGIN_METHODS_RE = /^https:\/\/service\.mkey\.163\.com\/mpay\/games\/([^/?#]+)\/login_methods(?:\?[^#]*)?$/;
    const MPAY_CONFIG_RE = /^https:\/\/service\.mkey\.163\.com\/mpay\/games\/([^/?#]+)\/config(?:\?[^#]*)?$/;
    const MPAY_CREATE_LOGIN_RE = /^https:\/\/service\.mkey\.163\.com\/mpay\/api\/qrcode\/create_login(?:\?[^#]*)?$/;
    const MPAY_QUERY_RE = /^https:\/\/service\.mkey\.163\.com\/mpay\/api\/qrcode\/query(?:\?[^#]*)?$/;
    const MPAY_EXCHANGE_TOKEN_RE = /^https:\/\/service\.mkey\.163\.com\/mpay\/api\/users\/login\/qrcode\/exchange_token(?:\?[^#]*)?$/;
    const MPAY_GAME_USER_RE = /^https:\/\/service\.mkey\.163\.com\/mpay\/games\/([^/?#]+)\/devices\/[^/?#]+\/users\/([^/?#]+)(?:\/(info|user_center|logout))?(?:\?[^#]*)?$/i;
    const MPAY_USERS_API_RE = /^https:\/\/service\.mkey\.163\.com(\/mpay\/api\/users\/[^?#]*)(?:\?([^#]*))?$/i;

    const HEX_SHA256_RE = /^[a-fA-F0-9]{64}$/;
    const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
    const HOP_HEADER_RE = /^(?:content-length|content-encoding|transfer-encoding|connection)$/i;
    const FORWARD_STRIP_RE = /^(?:content-length|content-encoding|transfer-encoding|connection|x-requested-with)$/i;

    const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const SHA256_INIT = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    const SHA256_K = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const MD5_S = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const MD5_K = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
    ];

    let settled = false;

    function doneOnce(payload) {
        if (settled) return;
        settled = true;
        $done(payload);
    }

    function log(tag, detail) {
        if (!DEBUG) return;
        if (typeof console === "object" && console && typeof console.log === "function") {
            console.log("[netease-all] " + tag + (detail ? " | " + detail : ""));
        }
    }

    function notify(title, sub, detail) {
        log(title + " " + sub, detail);
        if (DEBUG && typeof $notification === "object" && $notification && typeof $notification.post === "function") {
            try {
                $notification.post(title, sub || "", detail || "");
            } catch (_) {}
        }
    }

    function isPlainObject(v) {
        return v !== null && typeof v === "object" && !Array.isArray(v);
    }

    function findHeaderKey(headers, name) {
        const lower = name.toLowerCase();
        return Object.keys(headers || {}).find((k) => k.toLowerCase() === lower);
    }

    function getHeader(headers, name) {
        const k = findHeaderKey(headers, name);
        return k ? headers[k] : "";
    }

    function hex2(b) {
        const v = b & 0xff;
        return (v < 16 ? "0" : "") + v.toString(16);
    }

    function utf8ToBytes(str) {
        const encoded = encodeURIComponent(String(str));
        const out = [];
        for (let i = 0; i < encoded.length; i++) {
            if (encoded[i] === "%") {
                out.push(parseInt(encoded.slice(i + 1, i + 3), 16));
                i += 2;
            } else {
                out.push(encoded.charCodeAt(i));
            }
        }
        return out;
    }

    function bytesToUtf8(bytes) {
        if (!bytes || !bytes.length) return "";
        if (typeof TextDecoder === "function") {
            try { return new TextDecoder("utf-8").decode(bytes); } catch (_) {}
        }
        let esc = "";
        for (let i = 0; i < bytes.length; i++) esc += "%" + hex2(bytes[i]);
        try { return decodeURIComponent(esc); } catch (_) {
            let s = "";
            for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
            return s;
        }
    }

    function md5Hex(str) {
        const bytes = utf8ToBytes(str);
        const origLen = bytes.length;
        bytes.push(0x80);
        while (bytes.length % 64 !== 56) bytes.push(0);
        const lo = (origLen * 8) >>> 0;
        const hi = Math.floor((origLen * 8) / 0x100000000) >>> 0;
        for (let i = 0; i < 4; i++) bytes.push((lo >>> (i * 8)) & 0xff);
        for (let i = 0; i < 4; i++) bytes.push((hi >>> (i * 8)) & 0xff);

        let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
        const m = new Array(16);
        for (let off = 0; off < bytes.length; off += 64) {
            for (let i = 0; i < 16; i++) {
                const j = off + i * 4;
                m[i] = bytes[j] | (bytes[j + 1] << 8) | (bytes[j + 2] << 16) | (bytes[j + 3] << 24);
            }
            let a = a0, b = b0, c = c0, d = d0;
            for (let i = 0; i < 64; i++) {
                let f, g;
                if (i < 16) { f = (b & c) | (~b & d); g = i; }
                else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) & 15; }
                else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) & 15; }
                else { f = c ^ (b | ~d); g = (7 * i) & 15; }
                const tmp = (a + f + MD5_K[i] + m[g]) | 0;
                const s = MD5_S[i];
                const rot = (tmp << s) | (tmp >>> (32 - s));
                a = d; d = c; c = b; b = (b + rot) | 0;
            }
            a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
        }
        let out = "";
        for (const w of [a0, b0, c0, d0]) {
            out += hex2(w) + hex2(w >>> 8) + hex2(w >>> 16) + hex2(w >>> 24);
        }
        return out;
    }

    function rotr32(v, s) {
        return (v >>> s) | (v << (32 - s));
    }

    function sha256Bytes(messageBytes) {
        const padded = messageBytes.slice();
        const bitLen = padded.length * 8;
        padded.push(0x80);
        while (padded.length % 64 !== 56) padded.push(0);
        const hi = Math.floor(bitLen / 0x100000000);
        const lo = bitLen >>> 0;
        for (let i = 3; i >= 0; i--) padded.push((hi >>> (i * 8)) & 0xff);
        for (let i = 3; i >= 0; i--) padded.push((lo >>> (i * 8)) & 0xff);

        const state = SHA256_INIT.slice();
        const w = new Array(64);
        for (let off = 0; off < padded.length; off += 64) {
            for (let i = 0; i < 16; i++) {
                const j = off + i * 4;
                w[i] = (padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3];
            }
            for (let i = 16; i < 64; i++) {
                const w15 = w[i - 15], w2 = w[i - 2];
                const s0 = rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3);
                const s1 = rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10);
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
            }
            let [a, b, c, d, e, f, g, h] = state;
            for (let i = 0; i < 64; i++) {
                const sum1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
                const ch = (e & f) ^ (~e & g);
                const t1 = (h + sum1 + ch + SHA256_K[i] + w[i]) | 0;
                const sum0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
                const maj = (a & b) ^ (a & c) ^ (b & c);
                const t2 = (sum0 + maj) | 0;
                h = g; g = f; f = e; e = (d + t1) | 0;
                d = c; c = b; b = a; a = (t1 + t2) | 0;
            }
            state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0;
            state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
            state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0;
            state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
        }
        const out = [];
        for (let i = 0; i < 8; i++) {
            const x = state[i];
            out.push((x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff);
        }
        return out;
    }

    function sha256Hex(str) {
        return sha256Bytes(utf8ToBytes(str)).map(hex2).join("");
    }

    function hmacSha256Bytes(keyStr, msgStr) {
        let kb = utf8ToBytes(keyStr);
        if (kb.length > 64) kb = sha256Bytes(kb);
        while (kb.length < 64) kb.push(0);
        const ipad = kb.map((x) => x ^ 0x36);
        const opad = kb.map((x) => x ^ 0x5c);
        return sha256Bytes(opad.concat(sha256Bytes(ipad.concat(utf8ToBytes(msgStr)))));
    }

    function hmacSha256Hex(keyStr, msgStr) {
        return hmacSha256Bytes(keyStr, msgStr).map(hex2).join("");
    }

    function hmacSha256Base64(keyStr, msgStr) {
        return base64EncodeBytes(hmacSha256Bytes(keyStr, msgStr));
    }

    function base64EncodeBytes(bytes) {
        let out = "";
        for (let i = 0; i < bytes.length; i += 3) {
            const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
            out +=
                B64_ALPHABET[(n >>> 18) & 63] +
                B64_ALPHABET[(n >>> 12) & 63] +
                (i + 1 < bytes.length ? B64_ALPHABET[(n >>> 6) & 63] : "=") +
                (i + 2 < bytes.length ? B64_ALPHABET[n & 63] : "=");
        }
        return out;
    }

    function base64DecodeBytes(b64) {
        const clean = String(b64 || "").replace(/\s+/g, "");
        if (!clean || !BASE64_RE.test(clean)) throw new Error("invalid_base64");
        const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
        const out = new Uint8Array((clean.length / 4) * 3 - pad);
        let p = 0;
        for (let i = 0; i < clean.length; i += 4) {
            const a = B64_ALPHABET.indexOf(clean[i]);
            const b = B64_ALPHABET.indexOf(clean[i + 1]);
            const c = clean[i + 2] === "=" ? 0 : B64_ALPHABET.indexOf(clean[i + 2]);
            const d = clean[i + 3] === "=" ? 0 : B64_ALPHABET.indexOf(clean[i + 3]);
            const n = (a << 18) | (b << 12) | (c << 6) | d;
            out[p++] = (n >>> 16) & 0xff;
            if (clean[i + 2] !== "=") out[p++] = (n >>> 8) & 0xff;
            if (clean[i + 3] !== "=") out[p++] = n & 0xff;
        }
        return out;
    }

    function base64EncodeUtf8(str) {
        return base64EncodeBytes(utf8ToBytes(str));
    }

    function decodeSauthJsonFlexible(raw) {
        if (isPlainObject(raw)) return { obj: raw, fmt: "obj" };
        if (typeof raw !== "string") return { obj: null, fmt: typeof raw };
        let s = raw.trim();
        if (!s) return { obj: null, fmt: "empty" };
        if (s.startsWith("{")) return { obj: JSON.parse(s), fmt: "json" };
        if (s.startsWith('"') && s.endsWith('"')) {
            try {
                const unq = JSON.parse(s);
                if (typeof unq === "string") s = unq.trim();
                if (s.startsWith("{")) return { obj: JSON.parse(s), fmt: "quoted_json" };
            } catch (_) {}
        }
        if (s.indexOf("%") !== -1) {
            try {
                const dec = decodeURIComponent(s).trim();
                if (dec.startsWith("{")) return { obj: JSON.parse(dec), fmt: "url_json" };
                s = dec;
            } catch (_) {}
        }
        // Try flexible base64 (strip whitespace & escaped slashes, URL-safe, auto-pad)
        const b64Candidate = s.replace(/\\\//g, "/").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
        let padded = b64Candidate;
        while (padded.length % 4 !== 0) padded += "=";
        if (BASE64_RE.test(padded)) {
            const txt = base64DecodeUtf8(padded).trim();
            if (txt.startsWith("{")) return { obj: JSON.parse(txt), fmt: "b64_json" };
            return { obj: null, fmt: "b64_nonjson(len=" + txt.length + ")" };
        }
        const bad = Array.from(new Set(b64Candidate.replace(/[A-Za-z0-9+/=]/g, "").split(""))).slice(0, 8).join("");
        return { obj: null, fmt: "unknown(len=" + s.length + ",bad=" + bad + ")" };
    }

    function base64DecodeFlexibleUtf8(raw) {
        let clean = String(raw || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
        while (clean.length % 4 !== 0) clean += "=";
        return base64DecodeUtf8(clean);
    }

    function base64DecodeUtf8(b64) {
        if (typeof b64 !== "string" || b64.length === 0 || b64.length > 524288 || !BASE64_RE.test(b64)) {
            throw new Error("invalid_base64");
        }
        let esc = "";
        for (let i = 0; i < b64.length; i += 4) {
            const a = B64_ALPHABET.indexOf(b64[i]);
            const b = B64_ALPHABET.indexOf(b64[i + 1]);
            const c = b64[i + 2] === "=" ? 0 : B64_ALPHABET.indexOf(b64[i + 2]);
            const d = b64[i + 3] === "=" ? 0 : B64_ALPHABET.indexOf(b64[i + 3]);
            const n = (a << 18) | (b << 12) | (c << 6) | d;
            const cnt = b64[i + 2] === "=" ? 1 : b64[i + 3] === "=" ? 2 : 3;
            for (let j = 0; j < cnt; j++) esc += "%" + hex2((n >>> (16 - j * 8)) & 0xff);
        }
        return decodeURIComponent(esc);
    }

    function quoteStrict(v) {
        return encodeURIComponent(String(v === undefined || v === null ? "" : v))
            .replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
    }

    function encodeForm(obj) {
        return Object.keys(obj)
            .filter((k) => obj[k] !== undefined && obj[k] !== null)
            .map((k) => quoteStrict(k) + "=" + quoteStrict(obj[k]))
            .join("&");
    }

    function parseQuery(qs) {
        const out = {};
        if (!qs) return out;
        for (const pair of qs.split("&")) {
            if (!pair) continue;
            const eq = pair.indexOf("=");
            const k = eq >= 0 ? pair.slice(0, eq) : pair;
            const v = eq >= 0 ? pair.slice(eq + 1) : "";
            try {
                out[decodeURIComponent(k.replace(/\+/g, " "))] = decodeURIComponent(v.replace(/\+/g, " "));
            } catch (_) {
                out[k] = v;
            }
        }
        return out;
    }

    function randomChars(chars, len) {
        let s = "";
        for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
        return s;
    }

    function randomHex(len) {
        return randomChars("0123456789abcdef", len);
    }

    function randomDigits(len) {
        return randomChars("0123456789", len);
    }

    function randomUuid() {
        const h = randomHex(32);
        return h.slice(0, 8) + "-" + h.slice(8, 12) + "-4" + h.slice(13, 16) + "-a" + h.slice(17, 20) + "-" + h.slice(20, 32);
    }

    function escapeXml(str) {
        return String(str === undefined || str === null ? "" : str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;");
    }

    function parseXmlTag(xml, tag) {
        if (typeof xml !== "string") return "";
        const re = new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i");
        const m = re.exec(xml);
        if (!m) return "";
        return m[1].trim()
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&quot;/g, "\"")
            .replace(/&apos;/g, "'")
            .replace(/&amp;/g, "&");
    }

    function parseCookieString(cookieStr) {
        const jar = {};
        if (typeof cookieStr !== "string" || !cookieStr) return jar;
        for (const part of cookieStr.split(";")) {
            const eq = part.indexOf("=");
            if (eq <= 0) continue;
            const k = part.slice(0, eq).trim();
            const v = part.slice(eq + 1).trim();
            if (k) jar[k] = v;
        }
        return jar;
    }

    function mergeSetCookies(jar, headers) {
        const out = Object.assign({}, jar || {});
        if (!headers) return out;
        for (const k of Object.keys(headers)) {
            if (k.toLowerCase() !== "set-cookie") continue;
            const raw = headers[k];
            const rawList = Array.isArray(raw) ? raw : [raw];
            for (const entry of rawList) {
                const items = String(entry).split(/,\s*(?=[^;,=\s]+=)/);
                for (const item of items) {
                    const first = String(item).split(";")[0];
                    const eq = first.indexOf("=");
                    if (eq <= 0) continue;
                    const name = first.slice(0, eq).trim();
                    const val = first.slice(eq + 1).trim();
                    if (name) out[name] = val;
                }
            }
        }
        return out;
    }

    function serializeCookies(jar) {
        return Object.keys(jar || {})
            .filter((k) => jar[k] !== undefined && jar[k] !== "")
            .map((k) => k + "=" + jar[k])
            .join("; ");
    }

    function encodeUrlQueryAllowed(str) {
        const bytes = utf8ToBytes(String(str));
        let out = "";
        for (let i = 0; i < bytes.length; i++) {
            const b = bytes[i];
            const ok =
                (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39) ||
                b === 0x2d || b === 0x2e || b === 0x5f || b === 0x7e ||
                b === 0x21 || b === 0x24 || b === 0x26 || b === 0x27 ||
                b === 0x28 || b === 0x29 || b === 0x2a || b === 0x2b ||
                b === 0x2c || b === 0x3b || b === 0x3d || b === 0x3a ||
                b === 0x40 || b === 0x2f || b === 0x3f;
            out += ok ? String.fromCharCode(b) : "%" + hex2(b).toUpperCase();
        }
        return out;
    }

    // ── Multi-Game Registry & Persistent State ($persistentStore) ──

    function getGame(gameId) {
        if (typeof gameId === "string" && Object.prototype.hasOwnProperty.call(GAMES, gameId)) {
            return GAMES[gameId];
        }
        return null;
    }

    function resolveGameId(raw) {
        return getGame(raw) ? raw : DEFAULT_GAME_ID;
    }

    function getModesForGame(gameId) {
        return MODES.filter((m) => m.auth === "none" || Boolean(getChannelCfg(gameId, m.id)));
    }

    function getChannelCfg(gameId, channelId) {
        const game = getGame(gameId);
        if (!game || !game.channels) return null;
        if (channelId === "myapp_qq") {
            const m = game.channels.myapp;
            return m && m.offer_id ? m : null;
        }
        return game.channels[channelId] || null;
    }

    function makeEmptyGameState() {
        return { activeMode: "ios", creds: {}, accounts: {}, pendingQr: {}, devices: {}, savedQrSauth: null, savedQrUsers: {} };
    }

    function getGameState(state, gameId) {
        const gid = resolveGameId(gameId);
        if (!isPlainObject(state.games)) state.games = {};
        if (!isPlainObject(state.games[gid])) state.games[gid] = makeEmptyGameState();
        const gs = state.games[gid];
        if (typeof gs.activeMode !== "string") gs.activeMode = "ios";
        if (!isPlainObject(gs.creds)) gs.creds = {};
        if (!isPlainObject(gs.accounts)) gs.accounts = {};
        if (!isPlainObject(gs.pendingQr)) gs.pendingQr = {};
        if (!isPlainObject(gs.devices)) gs.devices = {};
        return gs;
    }

    // ── Multi-Account Credential Store ────────────────────────

    function deriveChannelAccountId(channelId, cred) {
        if (!isPlainObject(cred)) return "acct_" + String(channelId || "");
        let raw = "";
        if (channelId === "4399com" || channelId === "bilibili_sdk") raw = cred.uid;
        else if (channelId === "huawei") raw = cred.userId;
        else if (channelId === "honor_sdk") raw = cred.userId || (cred.unionToken && cred.unionToken.openId);
        else if (channelId === "nearme_vivo") raw = cred.openId || cred.subOpenId;
        else if (channelId === "oppo") raw = (cred.loginResp && cred.loginResp.ssoid) || cred.chosenAccountId;
        else if (channelId === "myapp" || channelId === "myapp_qq") raw = cred.openid;
        else if (channelId === "uc_platform") raw = cred.passportKey || cred.accountId;
        else if (channelId === "kuaishou_new") raw = cred.gameId;
        else if (channelId === "m233") raw = cred.m233Uuid;
        const s = String(raw || "").trim();
        if (s) return s;
        return String(cred._accountId || ("acct_" + String(channelId || "ch")));
    }

    function extractChannelUid(channelId, cred) {
        if (!isPlainObject(cred)) return "";
        if (channelId === "oppo") {
            return String(cred.chosenAccountId || (cred.loginResp && cred.loginResp.ssoid) || "");
        }
        if (channelId === "kuaishou_new") {
            return String(cred.gameId || "");
        }
        if (channelId === "m233") {
            return String(cred.m233Uuid || "");
        }
        return String(
            cred.uid || cred.subOpenId || cred.chosenAccountId || cred.openid ||
            cred.userId || cred.accountId || (cred.unionToken && cred.unionToken.openId) || ""
        );
    }

    function getChannelBucket(gs, channelId) {
        if (!isPlainObject(gs.creds)) gs.creds = {};
        if (!isPlainObject(gs.accounts)) gs.accounts = {};
        const raw = gs.accounts[channelId];
        if (isPlainObject(raw) && Array.isArray(raw.list)) {
            const list = raw.list.filter((e) => isPlainObject(e) && e.id && isPlainObject(e.cred));
            let activeId = typeof raw.activeId === "string" ? raw.activeId : "";
            if (list.length > 0 && !list.some((e) => e.id === activeId)) {
                activeId = list[0].id;
            }
            return { activeId: list.length ? activeId : "", list };
        }
        const legacy = gs.creds[channelId];
        if (isPlainObject(legacy)) {
            const id = deriveChannelAccountId(channelId, legacy);
            return { activeId: id, list: [{ id, cred: legacy }] };
        }
        return { activeId: "", list: [] };
    }

    function persistChannelBucket(gs, channelId, bucket) {
        if (!isPlainObject(gs.creds)) gs.creds = {};
        if (!isPlainObject(gs.accounts)) gs.accounts = {};
        const list = Array.isArray(bucket && bucket.list)
            ? bucket.list.filter((e) => isPlainObject(e) && e.id && isPlainObject(e.cred))
            : [];
        if (list.length === 0) {
            delete gs.accounts[channelId];
            delete gs.creds[channelId];
            return;
        }
        let activeId = typeof bucket.activeId === "string" ? bucket.activeId : "";
        let activeEntry = list.find((e) => e.id === activeId);
        if (!activeEntry) {
            activeEntry = list[0];
            activeId = activeEntry.id;
        }
        gs.accounts[channelId] = { activeId, list };
        gs.creds[channelId] = activeEntry.cred;
    }

    function getChannelCred(gs, channelId) {
        const bucket = getChannelBucket(gs, channelId);
        if (bucket.list.length === 0) return null;
        const entry = bucket.list.find((e) => e.id === bucket.activeId) || bucket.list[0];
        return entry ? entry.cred : null;
    }

    function findChannelCredById(gs, channelId, accountId) {
        const aid = String(accountId || "").trim();
        if (!aid) return null;
        const bucket = getChannelBucket(gs, channelId);
        const entry = bucket.list.find((e) => e.id === aid);
        return entry ? entry.cred : null;
    }

    function saveChannelCred(gs, channelId, cred) {
        if (!isPlainObject(cred)) return "";
        const bucket = getChannelBucket(gs, channelId);
        const id = deriveChannelAccountId(channelId, cred);
        const copy = Object.assign({}, cred);
        const idx = bucket.list.findIndex((e) => e.id === id);
        if (idx >= 0) bucket.list[idx] = { id, cred: copy };
        else bucket.list.push({ id, cred: copy });
        bucket.activeId = id;
        persistChannelBucket(gs, channelId, bucket);
        return id;
    }

    function selectChannelAccount(gs, channelId, accountId) {
        const aid = String(accountId || "").trim();
        const bucket = getChannelBucket(gs, channelId);
        if (!aid || !bucket.list.some((e) => e.id === aid)) return false;
        bucket.activeId = aid;
        persistChannelBucket(gs, channelId, bucket);
        return true;
    }

    function removeChannelAccount(gs, channelId, accountId) {
        const aid = String(accountId || "").trim();
        const bucket = getChannelBucket(gs, channelId);
        const nextList = bucket.list.filter((e) => e.id !== aid);
        const removed = nextList.length !== bucket.list.length;
        const nextActive = bucket.activeId === aid
            ? (nextList.length ? nextList[0].id : "")
            : bucket.activeId;
        persistChannelBucket(gs, channelId, { activeId: nextActive, list: nextList });
        return { removed, remaining: nextList.length, activeId: nextActive };
    }

    function clearChannelCreds(gs, channelId) {
        if (isPlainObject(gs.accounts)) delete gs.accounts[channelId];
        if (isPlainObject(gs.creds)) delete gs.creds[channelId];
    }

    // ── End Multi-Account Credential Store ────────────────────

    function hasPersistentStore() {
        return (
            typeof $persistentStore === "object" &&
            $persistentStore !== null &&
            typeof $persistentStore.read === "function" &&
            typeof $persistentStore.write === "function"
        );
    }

    function loadState() {
        const def = {
            panelGame: DEFAULT_GAME_ID,
            redirectGame: DEFAULT_GAME_ID,
            qrRemember: false,
            games: {},
            pendingBridgeQr: null,
            pendingOppoWeb: null,
            pendingUcRecheck: null,
            lastQrSauth: null,
            lastQrChannel: null,
            updateCache: null,
            dismissedNotifyVersion: "",
            lastSeenVersion: "",
        };
        if (!hasPersistentStore()) return def;
        try {
            const raw = $persistentStore.read(STATE_KEY);
            if (!raw) return def;
            const parsed = JSON.parse(raw);
            if (!isPlainObject(parsed)) return def;
            const games = {};
            if (isPlainObject(parsed.games)) {
                for (const gid of Object.keys(parsed.games)) {
                    const g = parsed.games[gid];
                    if (!isPlainObject(g)) continue;
                    games[gid] = {
                        activeMode: typeof g.activeMode === "string" ? g.activeMode : "ios",
                        creds: isPlainObject(g.creds) ? g.creds : {},
                        accounts: isPlainObject(g.accounts) ? g.accounts : {},
                        pendingQr: isPlainObject(g.pendingQr) ? g.pendingQr : {},
                        devices: isPlainObject(g.devices) ? g.devices : {},
                        savedQrSauth: isPlainObject(g.savedQrSauth) ? g.savedQrSauth : null,
                        savedQrUsers: isPlainObject(g.savedQrUsers) ? g.savedQrUsers : {},
                    };
                }
            } else if (parsed.activeMode || isPlainObject(parsed.creds)) {
                // Migrate legacy flat layout into games[DEFAULT_GAME_ID]
                games[DEFAULT_GAME_ID] = {
                    activeMode: typeof parsed.activeMode === "string" ? parsed.activeMode : "ios",
                    creds: isPlainObject(parsed.creds) ? parsed.creds : {},
                    accounts: isPlainObject(parsed.accounts) ? parsed.accounts : {},
                    pendingQr: isPlainObject(parsed.pendingQr) ? parsed.pendingQr : {},
                    devices: isPlainObject(parsed.devices) ? parsed.devices : {},
                    savedQrSauth: null,
                    savedQrUsers: {},
                };
            }
            return {
                panelGame: resolveGameId(parsed.panelGame),
                redirectGame: resolveGameId(parsed.redirectGame),
                qrRemember: Boolean(parsed.qrRemember),
                games,
                pendingBridgeQr: isPlainObject(parsed.pendingBridgeQr) ? parsed.pendingBridgeQr : null,
                pendingOppoWeb: isPlainObject(parsed.pendingOppoWeb) ? parsed.pendingOppoWeb : null,
                pendingUcRecheck: isPlainObject(parsed.pendingUcRecheck) ? parsed.pendingUcRecheck : null,
                lastQrSauth: isPlainObject(parsed.lastQrSauth) ? parsed.lastQrSauth : null,
                lastQrChannel: isPlainObject(parsed.lastQrChannel) ? parsed.lastQrChannel : null,
                updateCache: isPlainObject(parsed.updateCache) ? parsed.updateCache : null,
                dismissedNotifyVersion: typeof parsed.dismissedNotifyVersion === "string" ? parsed.dismissedNotifyVersion : "",
                lastSeenVersion: typeof parsed.lastSeenVersion === "string" ? parsed.lastSeenVersion : "",
            };
        } catch (_) {
            return def;
        }
    }

    function saveState(state) {
        if (!hasPersistentStore()) return false;
        try {
            return Boolean($persistentStore.write(JSON.stringify(state), STATE_KEY));
        } catch (_) {
            return false;
        }
    }

    function writeTransientSlot(key, valueObj) {
        if (!hasPersistentStore()) return;
        try {
            $persistentStore.write(JSON.stringify(valueObj), key);
        } catch (_) {}
    }

    function clearTransientSlot(key) {
        if (!hasPersistentStore()) return;
        try {
            const removed = $persistentStore.write(null, key);
            if (!removed) $persistentStore.write("", key);
        } catch (_) {
            try { $persistentStore.write("", key); } catch (__) {}
        }
    }

    function consumeTransientSlot(key) {
        if (!hasPersistentStore()) return null;
        let raw = null;
        try { raw = $persistentStore.read(key); } catch (_) { raw = null; }
        if (raw !== null && raw !== undefined && raw !== "") {
            clearTransientSlot(key);
        }
        return typeof raw === "string" && raw.length > 0 ? raw : null;
    }

    // ── HTTP Helpers (Shadowrocket $httpClient / $done) ───────

    function getResponseStatus(resp) {
        if (!resp) return 0;
        if (resp.status !== undefined && resp.status !== null) return Number(resp.status);
        if (resp.statusCode !== undefined && resp.statusCode !== null) return Number(resp.statusCode);
        return 0;
    }

    function parseHttpStatusCode(status) {
        if (typeof status === "number") return status;
        const m = /(\d{3})/.exec(String(status || ""));
        return m ? parseInt(m[1], 10) : 200;
    }

    function formatErr(err) {
        if (!err) return "unknown_error";
        if (typeof err === "string") return err;
        if (typeof err.message === "string" && err.message) return err.message;
        if (typeof err.error === "string" && err.error) return err.error;
        try { return JSON.stringify(err); } catch (_) { return String(err); }
    }

    let _ioRecorder = null;

    async function withIoRecorder(fn) {
        const prev = _ioRecorder;
        const io = { httpResponses: 0, ioErrors: 0 };
        _ioRecorder = io;
        try {
            return await fn(io);
        } finally {
            _ioRecorder = prev;
        }
    }

    function fetchDirect(url, method, headers, body) {
        return new Promise((resolve, reject) => {
            if (typeof $httpClient !== "object" || !$httpClient) {
                reject(new Error("httpClient_unavailable"));
                return;
            }
            const h = Object.assign({}, headers || {});
            for (const k of Object.keys(h)) {
                if (FORWARD_STRIP_RE.test(k)) delete h[k];
            }
            const upper = String(method || "GET").toUpperCase();
            const opts = {
                url,
                headers: h,
                timeout: 15,
                "auto-redirect": false,
            };
            if (upper === "POST" || upper === "PUT" || upper === "PATCH") {
                opts.body = typeof body === "string" ? body : "";
            }
            const onResp = (error, response, data) => {
                if (error) {
                    if (_ioRecorder) _ioRecorder.ioErrors++;
                    const hm = /^https?:\/\/([^/?#]+)/i.exec(String(url || ""));
                    const host = hm ? hm[1] : "";
                    reject(new Error(formatErr(error) + (host ? " (" + host + ")" : "")));
                    return;
                }
                if (_ioRecorder) _ioRecorder.httpResponses++;
                const r = response || {};
                resolve({
                    statusCode: getResponseStatus(r),
                    headers: r.headers || {},
                    body: typeof data === "string" ? data : (data === undefined || data === null ? "" : String(data)),
                });
            };
            // IMPORTANT: Always invoke methods directly on $httpClient (never detach),
            // otherwise iOS JavaScriptCore throws "self type check failed for Objective-C instance method".
            try {
                if (upper === "POST") {
                    $httpClient.post(opts, onResp);
                } else if (upper === "PUT") {
                    if (typeof $httpClient.put === "function") $httpClient.put(opts, onResp);
                    else $httpClient.post(opts, onResp);
                } else if (upper === "DELETE") {
                    if (typeof $httpClient.delete === "function") $httpClient.delete(opts, onResp);
                    else $httpClient.get(opts, onResp);
                } else {
                    $httpClient.get(opts, onResp);
                }
            } catch (e) {
                if (_ioRecorder) _ioRecorder.ioErrors++;
                reject(e);
            }
        });
    }

    function srResponse(statusCode, headers, body) {
        const bodyStr = body === undefined || body === null ? "" : String(body);
        const h = Object.assign({}, headers || {});
        if (!findHeaderKey(h, "Content-Length")) {
            h["Content-Length"] = String(utf8ToBytes(bodyStr).length);
        }
        doneOnce({
            response: {
                status: Number(statusCode),
                headers: h,
                body: bodyStr,
            },
        });
    }

    function jsonReply(statusCode, obj) {
        srResponse(
            statusCode,
            { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
            JSON.stringify(obj)
        );
    }

    function htmlReply(status, html) {
        srResponse(
            parseHttpStatusCode(status),
            { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
            html
        );
    }

    function redirectReply(location) {
        srResponse(
            302,
            { Location: location, "Cache-Control": "no-store" },
            ""
        );
    }

    function htmlResponseReply(html) {
        const bodyStr = String(html || "");
        doneOnce({
            status: 200,
            headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
                "Content-Length": String(utf8ToBytes(bodyStr).length),
            },
            body: bodyStr,
        });
    }

    function jsonResponseReply(statusCode, obj) {
        const bodyStr = JSON.stringify(obj);
        doneOnce({
            status: Number(statusCode) || 200,
            headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store",
                "Content-Length": String(utf8ToBytes(bodyStr).length),
            },
            body: bodyStr,
        });
    }

    function htmlRedirectInResponse(location, title) {
        const safeUrl = String(location || PANEL_BASE);
        const escUrl = escapeXml(safeUrl);
        const html =
            '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
            '<meta http-equiv="refresh" content="0;url=' + escUrl + '">' +
            '<title>' + escapeXml(title || "正在返回控制台") + '</title></head><body>' +
            '<p>登录成功，正在返回控制台... <a href="' + escUrl + '">点击继续</a></p>' +
            '<script>location.replace(' + JSON.stringify(safeUrl) + ');</script></body></html>';
        htmlResponseReply(html);
    }

    // ── Channel 1: 4399 ───────────────────────────────────────

    function build4399Udid() {
        const now = new Date();
        const p2 = (n) => (n < 10 ? "0" : "") + n;
        const ts =
            String(now.getFullYear()) + p2(now.getMonth() + 1) + p2(now.getDate()) +
            p2(now.getHours()) + p2(now.getMinutes()) + p2(now.getSeconds());
        const prefix = ts + md5Hex(randomHex(32)) + "00";
        return prefix + md5Hex("cn.m4399.uuid" + prefix).slice(0, 14);
    }

    function build4399Device(cfg, prev, uid) {
        const d = isPlainObject(prev) ? prev : {};
        return {
            DEVICE_IDENTIFIER: String(d.DEVICE_IDENTIFIER || "pc-idv-login"),
            PLATFORM_TYPE: "android",
            SDK_VERSION: cfg.sdk_version,
            GAME_KEY: cfg.game_key,
            GAME_VERSION: String(d.GAME_VERSION || cfg.game_version || "1.0.0"),
            GAME_VERSION_CODE: Number(d.GAME_VERSION_CODE || cfg.game_version_code || 100),
            BID: cfg.package_name,
            RUNTIME: "android",
            CANAL_IDENTIFIER: CHANNEL_COMMON.m4399.channel,
            UDID: String(d.UDID || build4399Udid()),
            DEBUG: "false",
            VIP_INFO: "",
            TEAM: 0,
            UID: String(uid || ""),
            SCREEN_RESOLUTION: "1080*1920",
            DEVICE_MODEL: "Pixel 7",
            SYSTEM_VERSION: "13",
            NETWORK_TYPE: "wifi",
        };
    }

    async function post4399(url, device, extra) {
        const body = "device=" + quoteStrict(JSON.stringify(device)) + "&" + encodeForm(extra);
        const resp = await fetchDirect(url, "POST", {
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "User-Agent": CHANNEL_COMMON.m4399.ua,
        }, body);
        let data = null;
        try { data = JSON.parse(resp.body); } catch (_) {}
        return { statusCode: Number(resp.statusCode), data, code: isPlainObject(data) ? String(data.code || "") : "" };
    }

    function is4399Ok(data) {
        return isPlainObject(data) && (String(data.code) === "100" || String(data.code) === "200") &&
            isPlainObject(data.result) && Boolean(data.result.uid) && Boolean(data.result.state);
    }

    async function start4399Login(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "4399com");
        if (!cfg) return htmlReply("HTTP/1.1 200 OK", "<h3>当前游戏未配置 4399 渠道</h3><p><a href='" + PANEL_PATH + "'>返回控制面板</a></p>");
        const gs = getGameState(state, gid);
        const dev = build4399Device(cfg, gs.devices.m4399, "");
        gs.devices.m4399 = dev;
        state.panelGame = gid;
        state.redirectGame = gid;
        saveState(state);
        const res = await post4399(CHANNEL_COMMON.m4399.oauthApi, dev, { top_bar: "1" });
        const loginUrl = res.code === "607" && isPlainObject(res.data && res.data.result)
            ? String(res.data.result.login_url || res.data.result.login_url_backup || "")
            : "";
        if (!loginUrl) {
            return htmlReply("HTTP/1.1 200 OK", "<h3>获取 4399 登录链接失败</h3><p>code=" + res.code + "</p><p><a href='" + PANEL_PATH + "'>返回控制面板</a></p>");
        }
        return redirectReply(loginUrl);
    }

    async function handle4399CallbackResponse(qs) {
        const query = parseQuery(qs || "");
        const rawBody = typeof $response.body === "string" ? $response.body : "";
        let data = null;
        try { data = JSON.parse(rawBody); } catch (_) {}
        if (is4399Ok(data)) {
            const state = loadState();
            const gid = resolveGameId(state.redirectGame || state.panelGame);
            const game = getGame(gid);
            const gs = getGameState(state, gid);
            const r = data.result;
            const uid = String(r.uid);
            const prev = findChannelCredById(gs, "4399com", uid) || {};
            const cred = {
                uid,
                state: String(r.state),
                accessToken: String(r.access_token || prev.accessToken || ""),
                refreshToken: String(query.refresh_token || prev.refreshToken || ""),
                nick: String(r.nick || r.username || uid),
                updatedAt: Date.now(),
            };
            saveChannelCred(gs, "4399com", cred);
            gs.activeMode = "4399com";
            state.panelGame = gid;
            saveState(state);
            notify((game ? game.name : gid) + " 4399 登录成功", cred.nick, "已切换当前模式为 4399");
            return htmlRedirectInResponse(PANEL_BASE + "?game=" + encodeURIComponent(gid) + "&msg=4399_ok", "4399 登录成功");
        }
        return doneOnce({});
    }

    async function prepare4399Session(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "4399com");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "4399com");
        if (!cfg || !c || !c.uid || !c.state) return null;
        const dev = build4399Device(cfg, gs.devices.m4399, "");
        gs.devices.m4399 = dev;
        let cred = Object.assign({}, c);
        let diag = "cached";

        if (cred.refreshToken) {
            try {
                const r = await post4399(CHANNEL_COMMON.m4399.refreshApi, build4399Device(cfg, dev, cred.uid), {
                    refresh_token: cred.refreshToken, source: "4399", cloud_ext: "",
                });
                if (is4399Ok(r.data)) {
                    cred.uid = String(r.data.result.uid);
                    cred.state = String(r.data.result.state);
                    cred.accessToken = String(r.data.result.access_token || cred.accessToken || "");
                    cred.updatedAt = Date.now();
                    diag = "rt_ok";
                }
            } catch (_) {}
        }
        if (diag === "cached" && cred.state) {
            try {
                const r = await post4399(CHANNEL_COMMON.m4399.oauthApi, dev, { state: cred.state, source: "4399", refresh: "1" });
                if (is4399Ok(r.data)) {
                    cred.uid = String(r.data.result.uid);
                    cred.state = String(r.data.result.state);
                    cred.updatedAt = Date.now();
                    diag = "state_ok";
                }
            } catch (_) {}
        }
        saveChannelCred(gs, "4399com", cred);
        saveState(state);
        return {
            channel: "4399com",
            sdkVersion: cfg.sdk_version,
            uid: cred.uid,
            session: cred.state,
            escapeSlash: true,
            extraReq: { is_unisdk_guest: 0, get_access_token: "1", realname: JSON.stringify({ realname_type: 0, age: 22 }) },
            extraSeed: { realname: JSON.stringify({ realname_type: 0, age: 22 }) },
            diag,
        };
    }

    // ── Channel 2: Bilibili ───────────────────────────────────

    function biliSign(params, appKey) {
        const keys = Object.keys(params).sort();
        let plain = "";
        for (const k of keys) {
            if (k !== "sign" && params[k] !== undefined && params[k] !== null) {
                plain += String(params[k]);
            }
        }
        return md5Hex(plain + appKey);
    }

    async function startBiliQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "bilibili_sdk");
        if (!cfg) return { ok: false, error: "当前游戏未配置 B 站渠道" };
        const gs = getGameState(state, gid);
        const params = {
            game_id: cfg.bili_game_id,
            timestamp: String(Math.floor(Date.now() / 1000)),
        };
        params.sign = biliSign(params, cfg.app_key);
        const resp = await fetchDirect(CHANNEL_COMMON.bilibili.qrGenUrl, "POST", {
            "Content-Type": "application/x-www-form-urlencoded",
        }, encodeForm(params));
        const data = JSON.parse(resp.body || "{}");
        if (data.code !== 0 || !data.ticket) {
            return { ok: false, error: "B站二维码生成失败 code=" + data.code };
        }
        const ticket = String(data.ticket);
        const redirectUrl = String(data.redirect_url || "https://game.bilibili.com/sdk/scanH5/");
        const gameBaseId = data.game_base_id !== undefined && data.game_base_id !== null ? String(data.game_base_id) : "";
        const sep = redirectUrl.indexOf("?") === -1 ? "?" : "&";
        const qrContent = redirectUrl + sep + "ticket=" + quoteStrict(ticket) + "&fromNative=false&id=" + quoteStrict(gameBaseId);
        gs.pendingQr.bilibili_sdk = { ticket, createdAt: Date.now() };
        saveState(state);
        return { ok: true, kind: "text", qrText: qrContent, tip: "请使用哔哩哔哩 App 扫码登录" };
    }

    async function pollBiliQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "bilibili_sdk");
        const gs = getGameState(state, gid);
        const p = gs.pendingQr.bilibili_sdk;
        if (!cfg || !p || !p.ticket) return { status: "expired", msg: "请先生成二维码" };
        const params = {
            game_id: cfg.bili_game_id,
            is_gov_ver: "1",
            merchant_id: "",
            ticket: p.ticket,
            timestamp: String(Math.floor(Date.now() / 1000)),
            zone_id: "",
        };
        params.sign = biliSign(params, cfg.app_key);
        const resp = await fetchDirect(CHANNEL_COMMON.bilibili.qrPollUrl, "POST", {
            "Content-Type": "application/x-www-form-urlencoded",
        }, encodeForm(params));
        let data = {};
        try { data = JSON.parse(resp.body || "{}"); } catch (_) {}
        if (data.code === 0 && data.access_key && data.uid) {
            const cred = {
                uid: String(data.uid),
                accessKey: String(data.access_key),
                nick: String(data.uname || data.uid),
                expires: Number(data.expires || (Math.floor(Date.now() / 1000) + 30 * 86400)),
                updatedAt: Date.now(),
            };
            saveChannelCred(gs, "bilibili_sdk", cred);
            delete gs.pendingQr.bilibili_sdk;
            gs.activeMode = "bilibili_sdk";
            saveState(state);
            notify((game ? game.name : gid) + " B站 登录成功", cred.nick, "已切换当前模式为 B站");
            return { status: "ok", nick: cred.nick };
        }
        return { status: "pending", code: data.code };
    }

    async function prepareBiliSession(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "bilibili_sdk");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "bilibili_sdk");
        if (!cfg || !c || !c.uid || !c.accessKey) return null;
        let cred = Object.assign({}, c);
        let diag = "cached";
        try {
            const params = {
                access_key: cred.accessKey,
                game_id: cfg.bili_game_id,
                is_gov_ver: "1",
            };
            params.sign = biliSign(params, cfg.app_key);
            const resp = await fetchDirect(CHANNEL_COMMON.bilibili.autoLoginUrl + "?" + encodeForm(params), "POST", {});
            const data = JSON.parse(resp.body || "{}");
            if (data.code === 0 && data.uid) {
                cred.uid = String(data.uid);
                if (data.access_key) cred.accessKey = String(data.access_key);
                if (data.uname) cred.nick = String(data.uname);
                cred.updatedAt = Date.now();
                saveChannelCred(gs, "bilibili_sdk", cred);
                saveState(state);
                diag = "auto_ok";
            }
        } catch (_) {}
        return {
            channel: "bilibili_sdk",
            sdkVersion: cfg.sdk_version,
            uid: cred.uid,
            session: cred.accessKey,
            escapeSlash: true,
            extraReq: { is_unisdk_guest: 0, get_access_token: "1", realname: JSON.stringify({ realname_type: 0, age: 22 }) },
            extraSeed: { realname: JSON.stringify({ realname_type: 0, age: 22 }) },
            diag,
        };
    }

    // ── Channel 3: Huawei ─────────────────────────────────────

    function ensureHuaweiDevice(state, gameId) {
        const gs = getGameState(state, gameId);
        if (!isPlainObject(gs.devices.huawei) || !gs.devices.huawei.device_uuid) {
            gs.devices.huawei = {
                device_uuid: randomUuid(),
                deviceId: randomHex(64),
                deviceIdType: 4,
                brand: "HUAWEI",
                manufacturer: "HUAWEI",
                phoneType: "ALN-AL00",
                androidVersion: "12",
            };
            saveState(state);
        }
        return gs.devices.huawei;
    }

    function hwCtrId() {
        return String(Date.now()) + randomDigits(19);
    }

    async function hwPost(url, body, ctype, jar) {
        const headers = {
            "Content-Type": ctype,
            Authorization: String(Date.now()),
            "User-Agent": CHANNEL_COMMON.huawei.ua,
        };
        const ck = serializeCookies(jar);
        if (ck) headers.Cookie = ck;
        const resp = await fetchDirect(url + "&ctrID=" + hwCtrId(), "POST", headers, body);
        return { statusCode: Number(resp.statusCode), body: resp.body || "", cookies: mergeSetCookies(jar, resp.headers) };
    }

    async function startHuaweiQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "huawei");
        if (!cfg) return { ok: false, error: "当前游戏未配置华为渠道" };
        const gs = getGameState(state, gid);
        ensureHuaweiDevice(state, gid);
        const url = CHANNEL_COMMON.huawei.qrHost + "/DimensionalCode/getqrInfo?Version=" + CHANNEL_COMMON.huawei.ver +
            "&cVersion=HwID_5.3.0.312&blackScreen=0&appBrand=HUAWEI";
        const body = "version=53000&appID=com.huawei.hwid&loginChannel=7000700&reqClientType=701&confirmFlag=1&lang=zh_CN";
        let res;
        try {
            res = await hwPost(url, body, "application/x-www-form-urlencoded; charset=UTF-8", {});
        } catch (_) {
            res = await hwPost(url, body, "application/x-www-form-urlencoded; charset=UTF-8", {});
        }
        const data = JSON.parse(res.body || "{}");
        if (!data.qrToken || !data.content) {
            return { ok: false, error: "华为二维码获取失败 http=" + res.statusCode };
        }
        gs.pendingQr.huawei = {
            qrToken: String(data.qrToken),
            qrCode: String(data.qrCode || ""),
            cookies: res.cookies,
            createdAt: Date.now(),
        };
        saveState(state);
        return {
            ok: true,
            kind: "text",
            qrText: String(data.content),
            webUrl: String(data.content),
            webLabel: "网页登录",
            tip: "请使用手机扫码登录，或点下方「网页登录」",
        };
    }

    async function pollHuaweiQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const gs = getGameState(state, gid);
        const p = gs.pendingQr.huawei;
        if (p && p.done && Date.now() - Number(p.completedAt || 0) < 60000) {
            return { status: "ok", nick: String(p.nick || "") };
        }
        if (!p || !p.qrToken) return { status: "expired", msg: "请先生成二维码" };
        const url = CHANNEL_COMMON.huawei.qrHost + "/DimensionalCode/async?Version=" + CHANNEL_COMMON.huawei.ver +
            "&cVersion=HwID_5.3.0.312&blackScreen=0&appBrand=HUAWEI";
        let res;
        try {
            res = await hwPost(url, "qrToken=" + quoteStrict(p.qrToken), "application/x-www-form-urlencoded; charset=UTF-8", p.cookies);
        } catch (_) {
            return { status: "pending", code: "timeout" };
        }
        p.cookies = res.cookies;
        let scan = {};
        try { scan = JSON.parse(res.body || "{}"); } catch (_) {}
        const rc = String(scan.resultCode !== undefined ? scan.resultCode : "0");
        if (rc === "103000201") {
            delete gs.pendingQr.huawei;
            saveState(state);
            return { status: "expired", msg: "二维码已过期" };
        }
        if (!scan.userID) {
            gs.pendingQr.huawei = p;
            saveState(state);
            return { status: rc === "103000202" ? "scanned" : "pending", code: rc };
        }

        const dev = ensureHuaweiDevice(state, gid);
        const xml =
            '<?xml version="1.0" encoding="UTF-8"?><LoginByQrCodeReq>' +
            "<version>" + CHANNEL_COMMON.huawei.ver + "</version>" +
            "<accountType>" + escapeXml(scan.accountType || "0") + "</accountType>" +
            "<userAccount>" + escapeXml(scan.userAccount || "") + "</userAccount>" +
            "<userID>" + escapeXml(scan.userID || "") + "</userID>" +
            "<qrCode>" + escapeXml(p.qrCode || "") + "</qrCode>" +
            "<qrSiteID>" + escapeXml(scan.siteID || "1") + "</qrSiteID>" +
            "<code>" + escapeXml(scan.code || "") + "</code>" +
            "<appID>com.huawei.hwid</appID>" +
            "<reqClientType>7</reqClientType><loginChannel>7000000</loginChannel>" +
            "<osVersion>12</osVersion><plmn></plmn>" +
            "<uuid>" + escapeXml(dev.device_uuid) + "</uuid>" +
            "<languageCode>zh_CN</languageCode><deviceSecure>0</deviceSecure>" +
            "<mainAcctLogin>1</mainAcctLogin><clientID></clientID><riskToken></riskToken>" +
            "<deviceInfo><deviceID>" + escapeXml(dev.device_uuid) + "</deviceID>" +
            "<deviceType>6</deviceType><terminalType>Android</terminalType></deviceInfo>" +
            "<loginType>1</loginType></LoginByQrCodeReq>";

        const exUrl = CHANNEL_COMMON.huawei.asHost + "/AccountServer/IDM/loginByQrCode?Version=" + CHANNEL_COMMON.huawei.ver +
            "&cVersion=HwID_5.3.0.312&blackScreen=0&appBrand=HUAWEI";
        const ex = await hwPost(exUrl, xml, "text/html; charset=UTF-8", p.cookies);
        const st = parseXmlTag(ex.body, "serviceToken");
        if (!st) return { status: "error", msg: "华为换取 serviceToken 失败" };
        const nick = parseXmlTag(ex.body, "nickName") || String(scan.userAccount || scan.userID);

        saveChannelCred(gs, "huawei", {
            serviceToken: st,
            userId: String(scan.userID),
            nick,
            accessToken: "",
            expiredTime: 0,
            updatedAt: Date.now(),
        });
        gs.pendingQr.huawei = { done: true, nick, completedAt: Date.now() };
        gs.activeMode = "huawei";
        saveState(state);
        notify((game ? game.name : gid) + " 华为 登录成功", nick, "已切换当前模式为华为");
        return { status: "ok", nick };
    }

    async function ensureHuaweiGameToken(cfg, cred, dev, needOpenId, forceRefresh) {
        const now = Math.floor(Date.now() / 1000);
        if (!forceRefresh && cred.accessToken && cred.expiredTime && now < cred.expiredTime - 60 && (!needOpenId || cred.openId)) {
            return cred.accessToken;
        }
        const st = cred.serviceToken;
        if (!st || st.length < 20) return "";
        const transformed = st.slice(0, 20) + sha256Hex(st + ":" + cfg.package_name);
        const url = CHANNEL_COMMON.huawei.oauthHost + "/oauth2/v3/silent_token?client_id=" + cfg.app_id +
            "&sdkVersion=61400300&ctrID=" + hwCtrId();
        const body = encodeForm({
            grant_type: "service_token",
            service_token: transformed,
            scope: "openid",
            device_type: "6",
            package_name: cfg.package_name,
            siteId: "1",
            device_id: dev.device_uuid,
            need_code: "true",
            client_id: cfg.app_id,
        });
        const resp = await fetchDirect(url, "POST", {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: String(Date.now()),
            "User-Agent": CHANNEL_COMMON.huawei.ua,
        }, body);
        const data = JSON.parse(resp.body || "{}");
        if (!data.access_token || data.error) return "";
        cred.accessToken = String(data.access_token);
        if (data.open_id) cred.openId = String(data.open_id);
        cred.expiredTime = now + Number(data.expire_in || data.expires_in || 3600);
        return cred.accessToken;
    }

    async function prepareHuaweiSession(state, gameId, forceRefresh) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "huawei");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "huawei");
        if (!cfg || !c || !c.serviceToken) return null;
        const dev = ensureHuaweiDevice(state, gid);
        const cred = Object.assign({}, c);

        if (cfg.openid_auth) {
            const at = await ensureHuaweiGameToken(cfg, cred, dev, true, Boolean(forceRefresh));
            saveChannelCred(gs, "huawei", cred);
            saveState(state);
            if (!at || !cred.openId) return null;
            const extraData = JSON.stringify({
                playerLevel: "0",
                sdk_info: {
                    openid: String(cred.openId),
                    accessToken: String(at),
                    transtition_version: 2,
                },
            });
            return {
                channel: "huawei",
                sdkVersion: cfg.sdk_version,
                uid: String(cred.openId),
                session: String(at),
                escapeSlash: false,
                strictUrlEncodeValues: true,
                extraReq: {
                    is_unisdk_guest: 0,
                    anonymous: "",
                    get_access_token: "1",
                    extra_data: extraData,
                    timestamp: "",
                    realname: JSON.stringify({ realname_type: 0, duration: 0 }),
                },
                extraSeed: {
                    anonymous: "",
                    get_access_token: "1",
                    extra_data: extraData,
                    timestamp: "",
                    realname: JSON.stringify({ realname_type: 0, duration: 0 }),
                },
                diag: "hw_openid_ok",
            };
        }

        let authData = null;
        for (let attempt = 0; attempt < 2; attempt++) {
            const at = await ensureHuaweiGameToken(cfg, cred, dev, false, Boolean(forceRefresh) && attempt === 0);
            if (!at) return null;
            const bodyObj = {
                hmsSdkVersionCode: 60100302,
                hmsSdkVersionName: "6.1.0.302",
                hmsApkVersionName: "6.14.0.302",
                hmsApkVersionCode: 61400302,
                kitver: 61400300,
                thirdAppVersion: "1.5.99",
                clientPackage: "com.huawei.gamebox",
                locale: "zh_CN",
                timeZone: "Asia/Shanghai",
                serviceType: 47,
                odm: 0,
                countryCode: "CN",
                deviceId: dev.deviceId,
                deviceIdType: dev.deviceIdType,
                brand: dev.brand,
                manufacturer: dev.manufacturer,
                phoneType: dev.phoneType,
                androidVersion: dev.androidVersion,
                method: "client.hms.gs.getGameAuthSign",
                appId: cfg.app_id,
                cpId: cfg.cp_id,
                gamePackage: cfg.package_name,
                idType: 2,
                gamePopTime: 0,
                extraBody: "json=" + JSON.stringify({ appId: cfg.app_id }),
                accessToken: at,
            };
            const resp = await fetchDirect(CHANNEL_COMMON.huawei.gameApi, "POST", {
                "Content-Type": "application/x-www-form-urlencoded",
                "User-Agent": "com.huawei.hms.game/6.14.0.300 (Linux; Android 12; " + dev.phoneType + ") RestClient/7.0.6.300",
            }, encodeForm(bodyObj));
            const d = JSON.parse(resp.body || "{}");
            if (String(d.rtnCode) === "0" && d.playerId && d.gameAuthSign && d.ts) {
                authData = d;
                break;
            }
            if (String(d.rtnCode) === "2") {
                cred.accessToken = "";
                cred.expiredTime = 0;
            } else {
                break;
            }
        }

        saveChannelCred(gs, "huawei", cred);
        saveState(state);
        if (!authData) return null;

        const playerLevel = String(authData.playerLevel !== undefined ? authData.playerLevel : "1");
        const extraData = cfg.extra_sdk_info
            ? JSON.stringify({
                playerLevel,
                sdk_info: {
                    transtition_version: 1,
                    openId: String(authData.openId || ""),
                    accessToken: String(cred.accessToken || ""),
                },
            })
            : playerLevel;

        return {
            channel: "huawei",
            sdkVersion: cfg.sdk_version,
            uid: String(authData.playerId),
            session: String(authData.gameAuthSign),
            escapeSlash: false,
            strictUrlEncodeValues: true,
            extraReq: {
                is_unisdk_guest: 0,
                anonymous: "",
                get_access_token: cfg.extra_sdk_info ? "1" : "0",
                extra_data: extraData,
                timestamp: String(authData.ts),
                realname: JSON.stringify({ realname_type: 0, duration: 0 }),
            },
            extraSeed: {
                anonymous: "",
                get_access_token: cfg.extra_sdk_info ? "1" : "0",
                extra_data: extraData,
                timestamp: String(authData.ts),
                realname: JSON.stringify({ realname_type: 0, duration: 0 }),
            },
            diag: "hw_sign_ok",
        };
    }

    // ── Channel 4: Honor ──────────────────────────────────────

    function ensureHonorDevice(state, gameId) {
        const gs = getGameState(state, gameId);
        if (!isPlainObject(gs.devices.honor) || !gs.devices.honor.accountDeviceId) {
            gs.devices.honor = {
                accountDeviceId: randomUuid(),
                deviceId: randomHex(64),
                brand: "HONOR",
                manufacturer: "HONOR",
                phoneType: "PGT-AN10",
                androidVersion: "13",
            };
            saveState(state);
        }
        return gs.devices.honor;
    }

    async function honorAccountPost(site, svcIdx, path, body, ctype, dev, jar, extraQuery, gameHeaders) {
        const hc = CHANNEL_COMMON.honor;
        const hosts = hc.sites[String(site)] || hc.sites["1"];
        const q = Object.assign({
            Version: hc.ifaceVer,
            cVersion: "HiHonorID_" + hc.accountVer,
            blackScreen: "0",
            appBrand: "HONOR",
            ctrID: hwCtrId(),
        }, extraQuery || {});
        const headers = Object.assign({
            "Content-Type": ctype || "application/x-www-form-urlencoded; charset=UTF-8",
            "x-apk-version": hc.accountVer,
            PKG: hc.accountAppId,
            UUID: dev.accountDeviceId,
        }, gameHeaders ? gameHeaders : { Authorization: String(Date.now()) });
        const ck = serializeCookies(jar);
        if (ck) headers.Cookie = ck;
        const url = "https://" + hosts[svcIdx] + path + "?" + encodeForm(q);
        const resp = await fetchDirect(url, "POST", headers, body);
        return { statusCode: Number(resp.statusCode), body: resp.body || "", cookies: mergeSetCookies(jar, resp.headers) };
    }

    function honorTerminalInfo(cfg, dev, openId, token) {
        const hc = CHANNEL_COMMON.honor;
        return {
            openId: openId || "",
            accessToken: token || "",
            randomId: dev.deviceId,
            chId: hc.chId,
            pName: cfg.package_name,
            apkVer: hc.apkVer,
            apkVerName: hc.apkVerName,
            hman: dev.brand,
            htype: dev.phoneType,
            osVer: dev.androidVersion,
            language: "zh_CN",
        };
    }

    function parseHonorGameSession(data) {
        if (!isPlainObject(data)) return null;
        if (data.errorCode !== undefined && data.errorCode !== null && String(data.errorCode) !== "0") return null;
        const wrap = data.loginData || data.data || {};
        if (!isPlainObject(wrap)) return null;
        if (wrap.errorCode !== undefined && wrap.errorCode !== null && String(wrap.errorCode) !== "0") return null;
        const ld = isPlainObject(wrap.data) ? wrap.data : wrap;
        const ut = ld.unionToken;
        if (!isPlainObject(ut) || !ut.openId || !ut.token) return null;
        return { unionToken: ut, displayName: String(ld.displayName || "") };
    }

    async function honorExchangeOAuthCode(cfg, cred, dev, diagOut, grantPermission) {
        const st = cred.serviceToken;
        if (!st || st.length < 20) {
            if (diagOut) diagOut.detail = "empty_st";
            return "";
        }
        const transformed = st.slice(0, 20) + sha256Hex(st + ":" + cfg.package_name);
        const form = {
            grant_type: "service_token",
            service_token: transformed,
            scope: "openid",
            device_type: "6",
            package_name: cfg.package_name,
            siteId: String(cred.siteId || "1"),
            device_id: dev.accountDeviceId,
            need_code: "true",
            app_version: "",
            client_id: cfg.app_id,
        };
        if (grantPermission) form.isPermissionGranted = "1";
        const res = await honorAccountPost(
            cred.siteId || "1", 2, "/oauth2/v3/silent_token",
            encodeForm(form),
            "application/x-www-form-urlencoded; charset=UTF-8",
            dev, {},
            { client_id: cfg.app_id },
            { PKG: cfg.package_name, APPID: cfg.app_id, UID: cred.userId || "" }
        );
        let d = {};
        try { d = JSON.parse(res.body || "{}"); } catch (_) {}
        if (d.code) return String(d.code);
        if (diagOut) {
            diagOut.error = d.error !== undefined && d.error !== null ? String(d.error) : "";
            diagOut.subError = d.sub_error !== undefined && d.sub_error !== null ? String(d.sub_error) : "";
            const parts = [];
            if (diagOut.subError) parts.push("sub=" + diagOut.subError);
            if (diagOut.error) parts.push("err=" + diagOut.error);
            if (d.error_description) parts.push(String(d.error_description).slice(0, 60));
            if (parts.length === 0) parts.push("http=" + res.statusCode);
            diagOut.detail = parts.join(" ");
        }
        return "";
    }

    async function honorAggregateLogin(cfg, oauthCode, dev) {
        const hc = CHANNEL_COMMON.honor;
        const resp = await fetchDirect(hc.gameCenterApi + "/game/union/sdk/v1/aggregate/login", "POST", {
            apkVer: String(hc.apkVer),
            "core-version": String(hc.coreVer),
            "Area-Id": hc.areaId,
            "sdk-version": String(hc.coreVer),
            "x-uuid": dev.deviceId,
            "Content-Type": "application/json",
        }, JSON.stringify({
            amsPackageName: hc.amsPkg,
            appId: cfg.app_id,
            oauthCode,
            realNameAuthMode: 0,
            scene: 0,
            trackingStr: "",
            tInfo: honorTerminalInfo(cfg, dev, "", ""),
        }));
        let d = {};
        try { d = JSON.parse(resp.body || "{}"); } catch (_) {}
        return parseHonorGameSession(d);
    }

    async function honorConfigLogin(cfg, openId, token, dev) {
        const hc = CHANNEL_COMMON.honor;
        const resp = await fetchDirect(hc.gameCenterApi + "/game/union/sdk/v1/aggregate/configLogin", "POST", {
            apkVer: String(hc.apkVer),
            "core-version": String(hc.coreVer),
            "Area-Id": hc.areaId,
            "sdk-version": String(hc.coreVer),
            "x-uuid": dev.deviceId,
            "Content-Type": "application/json",
        }, JSON.stringify({
            amsPackageName: hc.amsPkg,
            appVersionCode: 0,
            realNameAuthMode: 0,
            scene: 0,
            trackingStr: "",
            tInfo: honorTerminalInfo(cfg, dev, openId, token),
        }));
        let d = {};
        try { d = JSON.parse(resp.body || "{}"); } catch (_) {}
        return parseHonorGameSession(d);
    }

    async function startHonorQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "honor_sdk");
        if (!cfg) return { ok: false, error: "当前游戏未配置荣耀渠道" };
        const gs = getGameState(state, gid);
        const dev = ensureHonorDevice(state, gid);
        const hc = CHANNEL_COMMON.honor;
        const qrForm = encodeForm({
            version: hc.ifaceVer,
            appID: hc.accountAppId,
            loginChannel: "7000700",
            reqClientType: "701",
            confirmFlag: "1",
            lang: "zh_CN",
        });
        let res;
        try {
            res = await honorAccountPost("1", 0, "/DimensionalCode/getqrInfo", qrForm, "application/x-www-form-urlencoded; charset=UTF-8", dev, {});
        } catch (_) {
            res = await honorAccountPost("1", 0, "/DimensionalCode/getqrInfo", qrForm, "application/x-www-form-urlencoded; charset=UTF-8", dev, {});
        }
        const info = JSON.parse(res.body || "{}");
        const content = String(info.content || "");
        const qIdx = content.indexOf("?");
        const qp = parseQuery(qIdx >= 0 ? content.slice(qIdx + 1) : "");
        const qrCode = String(qp.qRCode || info.qrCode || "");
        const qrSiteID = String(qp.qrSiteID || "1");
        if (!content || !info.qrToken || !qrCode) {
            return { ok: false, error: "荣耀二维码获取失败" };
        }
        gs.pendingQr.honor_sdk = {
            qrToken: String(info.qrToken),
            qrCode,
            qrSiteID,
            cookies: res.cookies,
            createdAt: Date.now(),
        };
        saveState(state);
        return {
            ok: true,
            kind: "text",
            qrText: content,
            webUrl: content,
            webLabel: "网页登录",
            tip: "请使用手机扫码登录，或点下方「网页登录」",
        };
    }

    async function pollHonorQr(state, gameId, confirmGrant) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "honor_sdk");
        const gs = getGameState(state, gid);
        const p = gs.pendingQr.honor_sdk;
        if (!cfg || !p) return { status: "expired", msg: "请先生成二维码" };
        const dev = ensureHonorDevice(state, gid);

        if (confirmGrant) {
            if (p.stage !== "grant" || !isPlainObject(p.grantCred) || Date.now() - Number(p.grantAt || 0) > 300000) {
                delete gs.pendingQr.honor_sdk;
                saveState(state);
                return { status: "expired", msg: "授权已过期，请重新扫码" };
            }
            const cred = p.grantCred;
            const oauthDiag = {};
            const oauthCode = await honorExchangeOAuthCode(cfg, cred, dev, oauthDiag, true);
            if (!oauthCode) {
                delete gs.pendingQr.honor_sdk;
                saveState(state);
                return { status: "error", msg: "荣耀授权失败" + (oauthDiag.detail ? " (" + oauthDiag.detail + ")" : "") };
            }
            const sessionData = await honorAggregateLogin(cfg, oauthCode, dev);
            if (!sessionData) return { status: "error", msg: "荣耀游戏中心登录失败" };
            cred.unionToken = sessionData.unionToken;
            if (sessionData.displayName) cred.nick = sessionData.displayName;
            saveChannelCred(gs, "honor_sdk", cred);
            gs.pendingQr.honor_sdk = { done: true, nick: cred.nick, completedAt: Date.now() };
            gs.activeMode = "honor_sdk";
            saveState(state);
            notify((game ? game.name : gid) + " 荣耀 登录成功", cred.nick, "已切换当前模式为荣耀");
            return { status: "ok", nick: cred.nick };
        }
        if (p.done && Date.now() - Number(p.completedAt || 0) < 60000) {
            return { status: "ok", nick: String(p.nick || "") };
        }
        if (p.stage === "grant" && Date.now() - Number(p.grantAt || 0) < 300000) {
            return {
                status: "need_grant",
                msg: "该账号尚未授权此游戏",
                tip: "请确认未登错账号或选错渠道（如华为服）",
            };
        }
        if (!p.qrToken) return { status: "expired", msg: "请先生成二维码" };
        const hc = CHANNEL_COMMON.honor;
        let res;
        try {
            res = await honorAccountPost(
                p.qrSiteID || "1", 0, "/DimensionalCode/async",
                encodeForm({ qrToken: p.qrToken }),
                "application/x-www-form-urlencoded; charset=UTF-8", dev, p.cookies
            );
        } catch (_) {
            return { status: "pending", code: "timeout" };
        }
        p.cookies = res.cookies;
        let scan = {};
        try { scan = JSON.parse(res.body || "{}"); } catch (_) {}
        const rc = String(scan.resultCode !== undefined ? scan.resultCode : "0");
        if (rc === "103000201") {
            delete gs.pendingQr.honor_sdk;
            saveState(state);
            return { status: "expired", msg: "二维码已过期" };
        }
        if (!(rc === "0" && scan.userID && scan.code)) {
            gs.pendingQr.honor_sdk = p;
            saveState(state);
            return { status: rc === "103000202" ? "scanned" : "pending", code: rc };
        }

        const site = String(scan.siteID || "1");
        const xml =
            '<?xml version="1.0" encoding="UTF-8"?><LoginByQrCodeReq>' +
            "<version>" + hc.ifaceVer + "</version>" +
            "<accountType>" + escapeXml(scan.accountType || "0") + "</accountType>" +
            "<userAccount>" + escapeXml(scan.userAccount || "") + "</userAccount>" +
            "<userID>" + escapeXml(scan.userID || "") + "</userID>" +
            "<qrCode>" + escapeXml(p.qrCode) + "</qrCode>" +
            "<qrSiteID>" + escapeXml(p.qrSiteID || "1") + "</qrSiteID>" +
            "<code>" + escapeXml(scan.code || "") + "</code>" +
            "<appID>" + hc.accountAppId + "</appID>" +
            "<reqClientType>7</reqClientType><loginChannel>7000000</loginChannel>" +
            "<osVersion>" + escapeXml(dev.androidVersion) + "</osVersion><plmn></plmn>" +
            "<uuid>" + escapeXml(dev.accountDeviceId) + "</uuid>" +
            "<languageCode>zh_CN</languageCode><deviceSecure>0</deviceSecure>" +
            "<mainAcctLogin>1</mainAcctLogin><clientID></clientID>" +
            "<riskToken>" + escapeXml(scan.riskToken || "") + "</riskToken>" +
            "<deviceInfo><deviceID>" + escapeXml(dev.accountDeviceId) + "</deviceID>" +
            "<deviceType>6</deviceType><terminalType>Android</terminalType></deviceInfo>" +
            "<loginType>1</loginType></LoginByQrCodeReq>";

        const ex = await honorAccountPost(site, 1, "/AccountServer/IDM/loginByQrCode", xml, "text/html; charset=UTF-8", dev, p.cookies);
        const st = parseXmlTag(ex.body, "serviceToken");
        if (!st) return { status: "error", msg: "荣耀换取 serviceToken 失败" };
        const userId = parseXmlTag(ex.body, "userID") || String(scan.userID);
        const nick = parseXmlTag(ex.body, "nickName") || String(scan.userAccount || userId);

        const cred = { serviceToken: st, siteId: site, userId, nick, unionToken: null, updatedAt: Date.now() };
        const oauthDiag = {};
        const oauthCode = await honorExchangeOAuthCode(cfg, cred, dev, oauthDiag);
        if (!oauthCode) {
            if (oauthDiag.error === "1301") {
                gs.pendingQr.honor_sdk = { stage: "grant", grantCred: cred, grantAt: Date.now() };
                saveState(state);
                return {
                    status: "need_grant",
                    msg: "该账号尚未授权此游戏",
                    tip: "请确认未登错账号或选错渠道（如华为服）",
                };
            }
            return { status: "error", msg: "荣耀获取游戏授权码失败" + (oauthDiag.detail ? " (" + oauthDiag.detail + ")" : "") };
        }
        const sessionData = await honorAggregateLogin(cfg, oauthCode, dev);
        if (!sessionData) return { status: "error", msg: "荣耀游戏中心登录失败" };

        cred.unionToken = sessionData.unionToken;
        if (sessionData.displayName) cred.nick = sessionData.displayName;
        saveChannelCred(gs, "honor_sdk", cred);
        gs.pendingQr.honor_sdk = { done: true, nick: cred.nick, completedAt: Date.now() };
        gs.activeMode = "honor_sdk";
        saveState(state);
        notify((game ? game.name : gid) + " 荣耀 登录成功", cred.nick, "已切换当前模式为荣耀");
        return { status: "ok", nick: cred.nick };
    }

    async function prepareHonorSession(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "honor_sdk");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "honor_sdk");
        if (!cfg || !c || (!c.unionToken && !c.serviceToken)) return null;
        const dev = ensureHonorDevice(state, gid);
        const cred = Object.assign({}, c);
        let diag = "cached";

        let refreshed = null;
        if (cred.unionToken && cred.unionToken.openId && cred.unionToken.token) {
            try {
                refreshed = await honorConfigLogin(cfg, cred.unionToken.openId, cred.unionToken.token, dev);
                if (refreshed) diag = "cfg_ok";
            } catch (_) {}
        }
        if (!refreshed && cred.serviceToken) {
            try {
                const code = await honorExchangeOAuthCode(cfg, cred, dev);
                if (code) {
                    refreshed = await honorAggregateLogin(cfg, code, dev);
                    if (refreshed) diag = "st_ok";
                }
            } catch (_) {}
        }
        if (refreshed) {
            cred.unionToken = refreshed.unionToken;
            if (refreshed.displayName) cred.nick = refreshed.displayName;
            cred.updatedAt = Date.now();
            saveChannelCred(gs, "honor_sdk", cred);
            saveState(state);
        }
        if (!cred.unionToken || !cred.unionToken.openId || !cred.unionToken.token) return null;

        return {
            channel: "honor_sdk",
            sdkVersion: cfg.sdk_version,
            uid: String(cred.unionToken.openId),
            session: String(cred.unionToken.token),
            escapeSlash: false,
            extraReq: {
                is_unisdk_guest: 0,
                get_access_token: "1",
                realname: JSON.stringify({ realname_type: 0, duration: 0 }),
            },
            extraSeed: {
                realname: JSON.stringify({ realname_type: 0, duration: 0 }),
            },
            diag,
        };
    }

    // ── Channel 5: VIVO ───────────────────────────────────────

    function vivoSleep(ms) {
        if (typeof setTimeout !== "function") return Promise.resolve();
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    async function vivoFetchSubAccounts(cfg, cookies) {
        const url = CHANNEL_COMMON.vivo.getBaseUrl + "?gamePackage=" + quoteStrict(cfg.package_name);
        const resp = await fetchDirect(url, "GET", {
            Cookie: serializeCookies(cookies),
            "User-Agent": CHANNEL_COMMON.vivo.ua,
        });
        const newCookies = mergeSetCookies(cookies, resp.headers);
        let d = {};
        try { d = JSON.parse(resp.body || "{}"); } catch (_) {}
        if (d.code !== 0 || !isPlainObject(d.data)) {
            return {
                ok: false,
                cookies: newCookies,
                code: d.code !== undefined ? d.code : null,
                msg: String(d.msg || ""),
                http: Number(resp.statusCode) || 0,
            };
        }
        return { ok: true, data: d.data, cookies: newCookies };
    }

    async function vivoFetchSubAccountsWithRetry(cfg, cookies) {
        let curCookies = Object.assign({}, cookies || {});
        let last = { ok: false, cookies: curCookies, code: null, msg: "", http: 0 };
        for (let attempt = 0; attempt < 2; attempt++) {
            if (attempt > 0) await vivoSleep(500);
            try {
                const res = await vivoFetchSubAccounts(cfg, curCookies);
                curCookies = res.cookies || curCookies;
                if (res.ok && Array.isArray(res.data.subAccounts) && res.data.subAccounts.length > 0) {
                    return res;
                }
                last = res;
            } catch (e) {
                last = {
                    ok: false,
                    cookies: curCookies,
                    code: "ERR",
                    msg: String((e && e.message) || e || ""),
                    http: 0,
                };
            }
        }
        return last;
    }

    function vivoRetryHtml(nextRetry) {
        const n = Number(nextRetry) || 1;
        return (
            '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<title>正在同步 VIVO 登录状态</title>' +
            '<style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;text-align:center;padding:48px 20px;color:#333;background:#f8f9fb}p{color:#666;font-size:14px}</style>' +
            '</head><body><h3>正在同步 VIVO 登录状态…</h3><p>第 ' + n + ' 次自动重试，请稍候</p>' +
            '<script>setTimeout(function(){' +
            'var u=location.href.split("#")[0].replace(/([?&])_vretry=\\d+&?/g,"$1").replace(/[?&]$/,"");' +
            'location.replace(u+(u.indexOf("?")>=0?"&":"?")+"_vretry=' + n + '");' +
            '},900);</script></body></html>'
        );
    }

    function vivoFailHtml(gid, info) {
        const panelUrl = PANEL_BASE + "?game=" + encodeURIComponent(gid);
        const detailParts = [];
        if (info && info.http) detailParts.push("HTTP " + info.http);
        if (info && info.code !== null && info.code !== undefined) detailParts.push("code=" + info.code);
        if (info && info.msg) detailParts.push(info.msg);
        const detailText = detailParts.length ? detailParts.join(" / ") : "未获取到小号列表";
        return (
            '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<title>VIVO 拉取小号失败</title>' +
            '<style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;text-align:center;padding:40px 20px;color:#333;background:#f8f9fb}' +
            '.detail{color:#666;font-size:13px;margin:10px 0 22px;word-break:break-all}' +
            '.btns{display:flex;gap:12px;justify-content:center;flex-wrap:wrap}' +
            'a,button{display:inline-block;padding:10px 18px;border-radius:10px;font-size:15px;text-decoration:none;border:none;cursor:pointer}' +
            '.btn-retry{background:#007aff;color:#fff}.btn-back{background:#e5e7eb;color:#111}</style>' +
            '</head><body><h3>VIVO 登录回调成功但拉取小号失败</h3>' +
            '<div class="detail">' + escapeXml(detailText) + '</div>' +
            '<div class="btns">' +
            '<button class="btn-retry" onclick="var u=location.href.split(\'#\')[0].replace(/([?&])_vretry=\\d+&?/g,\'$1\').replace(/[?&]$/,\'\');location.replace(u);">重新拉取</button>' +
            '<a class="btn-back" href="' + escapeXml(panelUrl) + '">返回控制面板</a>' +
            '</div></body></html>'
        );
    }

    async function vivoUseSubAccount(cfg, cookies, subOpenId) {
        const resp = await fetchDirect(CHANNEL_COMMON.vivo.useUrl, "POST", {
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: serializeCookies(cookies),
            "User-Agent": CHANNEL_COMMON.vivo.ua,
        }, encodeForm({
            noLoading: "true",
            subOpenId,
            gamePackage: cfg.package_name,
        }));
        const newCookies = mergeSetCookies(cookies, resp.headers);
        let d = {};
        try { d = JSON.parse(resp.body || "{}"); } catch (_) {}
        if (d.code !== 0 || !d.data) return { ok: false, cookies: newCookies };
        return { ok: true, openToken: String(d.data), cookies: newCookies };
    }

    async function handleVivoCallbackResponse(qs) {
        const query = parseQuery(qs || "");
        if (!query.openid) return doneOnce({});

        const reqCookie = getHeader($request.headers, "Cookie");
        const state = loadState();
        const gid = resolveGameId(state.redirectGame || state.panelGame);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "nearme_vivo");
        if (!cfg) {
            return htmlResponseReply("<h3>当前游戏未配置 VIVO 渠道</h3><p><a href='" + PANEL_BASE + "?game=" + encodeURIComponent(gid) + "'>返回控制面板</a></p>");
        }
        let cookies = mergeSetCookies(parseCookieString(reqCookie), $response.headers || {});
        const retryCount = parseInt(query._vretry || "0", 10) || 0;
        const info = await vivoFetchSubAccountsWithRetry(cfg, cookies);
        if (!info.ok || !Array.isArray(info.data.subAccounts) || info.data.subAccounts.length === 0) {
            log("vivo_subaccounts_fail", "gid=" + gid + " retry=" + retryCount + " http=" + info.http + " code=" + info.code + " cookies=" + Object.keys(cookies).length);
            if (retryCount < 2) return htmlResponseReply(vivoRetryHtml(retryCount + 1));
            return htmlResponseReply(vivoFailHtml(gid, info));
        }
        cookies = info.cookies;
        const subs = info.data.subAccounts.map((s) => ({
            subOpenId: String(s.subOpenId || ""),
            nickName: String(s.nickName || "默认帐号"),
        })).filter((s) => s.subOpenId);
        if (subs.length === 0) {
            return htmlResponseReply("<h3>未找到可用的 VIVO 小号</h3><p><a href='" + PANEL_BASE + "?game=" + encodeURIComponent(gid) + "'>返回控制面板</a></p>");
        }

        const gs = getGameState(state, gid);
        const openId = String(info.data.openId || query.openid);
        const prev = findChannelCredById(gs, "nearme_vivo", openId) || {};
        const chosen = subs.find((s) => s.subOpenId === prev.subOpenId) || subs[0];
        let useRes = { ok: false, openToken: "", cookies };
        try {
            useRes = await vivoUseSubAccount(cfg, cookies, chosen.subOpenId);
            if (!useRes.ok) {
                await vivoSleep(300);
                useRes = await vivoUseSubAccount(cfg, useRes.cookies || cookies, chosen.subOpenId);
            }
        } catch (_) {}
        cookies = useRes.cookies || cookies;

        const cred = {
            openId,
            nick: String(info.data.nickName || "") + "-" + chosen.nickName,
            subOpenId: chosen.subOpenId,
            openToken: useRes.ok ? useRes.openToken : "",
            subAccounts: subs,
            cookies,
            updatedAt: Date.now(),
        };
        saveChannelCred(gs, "nearme_vivo", cred);
        gs.activeMode = "nearme_vivo";
        state.panelGame = gid;
        saveState(state);
        notify((game ? game.name : gid) + " VIVO 登录成功", cred.nick, "共 " + subs.length + " 个小号，可在面板切换");
        return htmlRedirectInResponse(PANEL_BASE + "?game=" + encodeURIComponent(gid) + "&msg=vivo_ok", "VIVO 登录成功");
    }


    const VIVO_QR = {
        baseUrl: "https://passport.vivo.com.cn",
        authUrl: "https://passport.vivo.com.cn/v3/web/login/authorize?client_id=67&redirect_uri=" +
            encodeURIComponent("https://joint.vivo.com.cn/game-subaccount-login?from=login"),
        rsaSpki: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAgF21fulwAZs3l6ru8M2f" +
            "LPDO9Y4+0zOF0Dblz7nOmrGYGDIpcPwegNYLvpQrcFq2YjfCzVF+n1xd+k8hiYxd" +
            "wggp9oiB9UCN4MLr+qOZXtWKxBJDQAOn3w+tu0SwGwKsONI+CDGtF5l5yfjAunTY" +
            "wLduc3aqZjPmo2UXbGdGqrGbxPS5lY3/kZykce+i+txO7vYfJevHYyg5eaOGfpjN" +
            "8/666L60mv+Xpqd272c3VcbjbYW5ZJCljhZnHR+cPeAyn6P5encb0afQhoyz0LnA" +
            "RiRP51C9Nv4avG/RbGgD2o4asbaEXJ6zPgDxRE4e34EkhGM46XcmmJeQSA54LSJ4" +
            "3QIDAQAB",
        aesIvStr: "16-Bytes--String",
    };

    let _vivoQrRsaPub = null;
    function getVivoQrRsaPub() {
        if (!_vivoQrRsaPub) _vivoQrRsaPub = parseDerRsaSpki(VIVO_QR.rsaSpki);
        return _vivoQrRsaPub;
    }

    function vivoEncodeParams(obj) {
        const parts = [];
        for (const k of Object.keys(obj || {})) {
            const v = obj[k];
            parts.push(k + "=" + encodeURIComponent(v === null || v === undefined ? "" : String(v)));
        }
        return parts.join("&");
    }

    async function vivoPassportSafePost(pathStr, paramsObj, cookies) {
        const ts = Date.now();
        const full = Object.assign({}, paramsObj || {}, {
            countryCode: "CN",
            deviceType: "pc",
            timeStamp: ts,
            nounce: md5Hex(String(ts) + Math.floor(1000 * Math.random())),
            locale: "zh_CN",
            authcookie: 1,
            e: 3,
            msminv: "26060500",
        });
        const aesKeyStr = randomHex(16);
        const aesKey = new Uint8Array(utf8ToBytes(aesKeyStr));
        const aesIv = new Uint8Array(utf8ToBytes(VIVO_QR.aesIvStr));
        const encData = bytesToHexLower(aes128CbcEncrypt(new Uint8Array(utf8ToBytes(vivoEncodeParams(full))), aesKey, aesIv));
        const encKey = base64EncodeBytes(rsaPkcs1v15Encrypt(aesKey, getVivoQrRsaPub()));
        const body = vivoEncodeParams({ encData, encKey, encVer: "1_1_2" });
        const headers = {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: VIVO_QR.baseUrl,
            Referer: VIVO_QR.baseUrl + "/",
            "X-Requested-With": "XMLHttpRequest",
            "User-Agent": CHANNEL_COMMON.vivo.ua,
        };
        const ck = serializeCookies(cookies);
        if (ck) headers.Cookie = ck;
        const resp = await fetchDirect(VIVO_QR.baseUrl + pathStr, "POST", headers, body);
        const newCookies = mergeSetCookies(cookies, resp.headers);
        const raw = String(resp.body || "").trim();
        let data = {};
        if (raw.indexOf("enc:") === 0) {
            const dec = aes128CbcDecrypt(hexToBytes(raw.slice(4)), aesKey, aesIv);
            data = JSON.parse(bytesToUtf8(dec));
        } else if (raw.charAt(0) === "{") {
            data = JSON.parse(raw);
        }
        return { data, cookies: newCookies, statusCode: resp.statusCode };
    }

    async function startVivoQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "nearme_vivo");
        if (!cfg) return { ok: false, error: "当前游戏未配置 VIVO 渠道" };
        const res = await vivoPassportSafePost("/pass/QRCode/login/generateQRCode", { QRCodeScene: "pcLogin" }, {});
        const d = res && res.data;
        const webFallback = PANEL_PATH + "/start/nearme_vivo?game=" + encodeURIComponent(gid);
        if (!d || Number(d.code) !== 0 || !d.data || !d.data.scanCodeNum) {
            const msg = (d && d.msg) ? String(d.msg) : ("code=" + (d && d.code));
            return { ok: false, error: "VIVO 二维码获取失败：" + msg, webUrl: webFallback, webLabel: "网页登录" };
        }
        const gs = getGameState(state, gid);
        gs.pendingQr.nearme_vivo = {
            scanCodeNum: String(d.data.scanCodeNum),
            stage: "scan",
            cookies: res.cookies || {},
            nickName: "",
            openId: "",
            createdAt: Date.now(),
        };
        saveState(state);
        return {
            ok: true,
            kind: "text",
            qrText: String(d.data.scanCodeNum),
            webUrl: webFallback,
            webLabel: "网页登录",
            tip: "请打开“设置”>“vivo账号”扫码登录",
        };
    }

    async function pollVivoQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "nearme_vivo");
        const gs = getGameState(state, gid);
        const p = gs.pendingQr.nearme_vivo;
        if (!cfg || !p || !p.scanCodeNum) return { status: "expired", msg: "请先生成二维码" };

        if (p.stage !== "confirm") {
            const res = await vivoPassportSafePost("/pass/QRCode/login/checkQRCodeState", { scanCodeNum: p.scanCodeNum }, p.cookies || {});
            const d = res && res.data;
            p.cookies = res.cookies || p.cookies || {};
            const code = d && d.code !== undefined ? Number(d.code) : -1;
            if (code === 15015) return { status: "pending" };
            if (code === 15016) {
                delete gs.pendingQr.nearme_vivo;
                saveState(state);
                return { status: "expired", msg: "二维码已过期，请重新生成" };
            }
            if (code === 0) {
                p.stage = "confirm";
                if (d.data && d.data.nickName) p.nickName = String(d.data.nickName);
                if (d.data && d.data.openid) p.openId = String(d.data.openid);
                saveState(state);
                return { status: "scanned" };
            }
            delete gs.pendingQr.nearme_vivo;
            saveState(state);
            return { status: "error", msg: "VIVO 扫码状态查询失败：" + ((d && d.msg) || ("code=" + code)) };
        }

        const cRes = await vivoPassportSafePost("/pass/QRCode/login/checkUserConfirm", {
            scanCodeNum: p.scanCodeNum,
            rememberMe: true,
            clientId: "67",
        }, p.cookies || {});
        const cd = cRes && cRes.data;
        let cookies = cRes.cookies || p.cookies || {};
        const cCode = cd && cd.code !== undefined ? Number(cd.code) : -1;
        if (cCode === 15021) {
            p.cookies = cookies;
            saveState(state);
            return { status: "scanned" };
        }
        if (cCode === 15016 || cCode === 15022) {
            delete gs.pendingQr.nearme_vivo;
            saveState(state);
            return { status: "expired", msg: cCode === 15022 ? "已在手机端取消登录，请重新生成二维码" : "二维码已过期，请重新生成" };
        }
        if (cCode !== 0) {
            delete gs.pendingQr.nearme_vivo;
            saveState(state);
            return { status: "error", msg: "VIVO 扫码确认失败：" + ((cd && cd.msg) || ("code=" + cCode)) };
        }

        let authOpenId = p.openId || (cd && cd.data && cd.data.openid ? String(cd.data.openid) : "");
        let info = await vivoFetchSubAccounts(cfg, cookies);
        if (info.cookies) cookies = info.cookies;

        if (!info.ok || !Array.isArray(info.data && info.data.subAccounts) || info.data.subAccounts.length === 0) {
            try {
                const ar = await fetchDirect(VIVO_QR.authUrl, "GET", {
                    Referer: VIVO_QR.baseUrl + "/",
                    "User-Agent": CHANNEL_COMMON.vivo.ua,
                    Cookie: serializeCookies(cookies),
                });
                cookies = mergeSetCookies(cookies, ar.headers);
                const loc = getHeader(ar.headers, "Location");
                if (loc && loc.indexOf("openid=") !== -1) {
                    const q = parseQuery(loc.split("?")[1] || "");
                    if (q.openid) authOpenId = String(q.openid);
                }
            } catch (_) {}
            info = await vivoFetchSubAccountsWithRetry(cfg, cookies);
            if (info.cookies) cookies = info.cookies;
        }

        if (!info.ok || !Array.isArray(info.data && info.data.subAccounts) || info.data.subAccounts.length === 0) {
            delete gs.pendingQr.nearme_vivo;
            saveState(state);
            return {
                status: "error",
                msg: "VIVO 扫码成功但拉取小号失败 (code=" + info.code + (info.msg ? " " + info.msg : "") + ", ck=" + Object.keys(cookies).join(",") + ")",
            };
        }
        const subs = info.data.subAccounts.map((s) => ({
            subOpenId: String(s.subOpenId || ""),
            nickName: String(s.nickName || "默认帐号"),
        })).filter((s) => s.subOpenId);
        if (subs.length === 0) {
            delete gs.pendingQr.nearme_vivo;
            saveState(state);
            return { status: "error", msg: "未找到可用的 VIVO 小号" };
        }

        const openId = String(info.data.openId || authOpenId);
        const prev = findChannelCredById(gs, "nearme_vivo", openId) || {};
        const chosen = subs.find((s) => s.subOpenId === prev.subOpenId) || subs[0];
        let useRes = { ok: false, openToken: "", cookies };
        try {
            useRes = await vivoUseSubAccount(cfg, cookies, chosen.subOpenId);
            if (!useRes.ok) {
                await vivoSleep(300);
                useRes = await vivoUseSubAccount(cfg, useRes.cookies || cookies, chosen.subOpenId);
            }
        } catch (_) {}
        cookies = useRes.cookies || cookies;

        const cred = {
            openId,
            nick: String(info.data.nickName || p.nickName || "") + "-" + chosen.nickName,
            subOpenId: chosen.subOpenId,
            openToken: useRes.ok ? useRes.openToken : "",
            subAccounts: subs,
            cookies,
            updatedAt: Date.now(),
        };
        saveChannelCred(gs, "nearme_vivo", cred);
        gs.activeMode = "nearme_vivo";
        delete gs.pendingQr.nearme_vivo;
        saveState(state);
        notify((game ? game.name : gid) + " VIVO 扫码登录成功", cred.nick, "共 " + subs.length + " 个小号，可在面板切换");
        return { status: "ok", nick: cred.nick };
    }

    async function prepareVivoSession(state, gameId, forceRefresh) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "nearme_vivo");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "nearme_vivo");
        if (!cfg || !c || !c.subOpenId || !c.cookies) return null;
        const cred = Object.assign({}, c);
        let diag = "cached";
        if (forceRefresh) {
            try {
                const subRes = await vivoFetchSubAccounts(cfg, cred.cookies);
                if (subRes.cookies) cred.cookies = subRes.cookies;
                if (subRes.ok && Array.isArray(subRes.data && subRes.data.subAccounts) && subRes.data.subAccounts.length > 0) {
                    const subs = subRes.data.subAccounts.map((s) => ({
                        subOpenId: String(s.subOpenId || ""),
                        nickName: String(s.nickName || "默认帐号"),
                    })).filter((s) => s.subOpenId);
                    if (subs.length > 0) {
                        cred.subAccounts = subs;
                        const chosen = subs.find((s) => s.subOpenId === cred.subOpenId) || subs[0];
                        cred.subOpenId = chosen.subOpenId;
                        const baseNick = String(subRes.data.nickName || String(cred.nick || "").split("-")[0] || "");
                        cred.nick = (baseNick ? baseNick + "-" : "") + chosen.nickName;
                    }
                }
            } catch (_) {}
        }
        try {
            const useRes = await vivoUseSubAccount(cfg, cred.cookies, cred.subOpenId);
            if (useRes.ok && useRes.openToken) {
                cred.openToken = useRes.openToken;
                cred.cookies = useRes.cookies;
                cred.updatedAt = Date.now();
                saveChannelCred(gs, "nearme_vivo", cred);
                saveState(state);
                diag = "use_ok";
            }
        } catch (_) {}
        if (!cred.openToken) return null;

        return {
            channel: "nearme_vivo",
            sdkVersion: cfg.sdk_version,
            uid: String(cred.subOpenId),
            session: String(cred.openToken),
            escapeSlash: true,
            extraReq: {
                is_unisdk_guest: 0,
                get_access_token: "1",
                realname: JSON.stringify({ realname_type: 0, age: 22 }),
            },
            extraSeed: {
                realname: JSON.stringify({ realname_type: 0, age: 22 }),
            },
            diag,
        };
    }

    // ── Channel 5b: OPPO ──────────────────────────────────────

    let oppoRsqSeq = Math.floor(Date.now() / 1000) % 100000;

    function formatOppoDatePrefix() {
        const d = new Date();
        const p2 = (n) => (n < 10 ? "0" : "") + n;
        return String(d.getFullYear()).slice(-2) + p2(d.getMonth() + 1) + p2(d.getDate()) + p2(d.getHours());
    }

    function ensureOppoDevice(state, gameId, deviceIdOverride) {
        const gs = getGameState(state, gameId);
        const prev = isPlainObject(gs.devices.oppo) ? gs.devices.oppo : {};
        const guidUuid = (typeof prev.guidUuid === "string" && prev.guidUuid) ? prev.guidUuid : randomHex(32);
        const vaid = (typeof prev.vaid === "string" && /^\d{8}[0-9a-f]{32}$/.test(prev.vaid))
            ? prev.vaid
            : (formatOppoDatePrefix() + guidUuid.slice(0, 32));
        const udid = (typeof prev.udid === "string" && prev.udid) ? prev.udid : randomHex(32);
        const devId = (typeof deviceIdOverride === "string" && deviceIdOverride)
            ? deviceIdOverride
            : String(prev.deviceId || "");
        const changed = !prev.guidUuid || !prev.vaid || !prev.udid || devId !== String(prev.deviceId || "");
        const dev = {
            guidUuid,
            vaid,
            udid,
            deviceId: devId,
            guid: CHANNEL_COMMON.oppo.pkgHost + guidUuid,
        };
        if (changed) {
            gs.devices.oppo = { guidUuid, vaid, udid, deviceId: devId };
            saveState(state);
        }
        return dev;
    }

    function oppoBuildVipHeaders(dev) {
        const oc = CHANNEL_COMMON.oppo;
        const rawXDevice = { wd: 1600, ht: 900, devicetype: "Mobile" };
        const rawXApp = {
            ucVersion: 0,
            ucPackage: "",
            acVersion: 200202,
            acPackage: oc.pkgAccountSdk,
            payVersion: 0,
            appPackage: oc.pkgHost,
            deviceId: dev.deviceId,
            appVersion: oc.appVersion,
            instantVersion: "",
            hostPackage: oc.pkgHost,
            hostVersion: oc.appVersion,
            fromHT: "true",
            overseaClient: "false",
            foldMode: "",
        };
        const rawXContext = {
            country: "CN",
            maskRegion: "CN",
            timeZone: "Asia/Shanghai",
            locale: "zh_CN",
        };
        const rawXSdk = {
            sdkName: "UCBasic",
            sdkBuildTime: "2024-01-16 14:58:22",
            sdkVersionName: "2.0.8",
            headerRevisedVersion: 1,
        };
        const rawXSys = {
            romVersion: "0",
            osVersion: "12.0.0",
            androidVersion: "31",
            osVersionCode: "31",
            osBuildTime: 1752315442000,
            uid: "0",
            utype: "P",
            betaEnv: false,
            rpname: "dipper",
            rotaver: "0",
            guid: dev.guid,
        };
        const rawXSystem = {
            uid: "0",
            usn: "",
            utype: "P",
            rpname: "dipper",
            rotaver: "0",
        };
        const rawXDeviceInfo = {
            model: "MI",
            ht: 900,
            wd: 1600,
            brand: "Xiaomi",
            hardwareType: "Mobile",
            nfc: false,
            lsd: false,
        };
        const emptySec = JSON.stringify({
            imei: "",
            imei1: "",
            mac: "",
            serialNum: "",
            serial: "",
            wifissid: "",
            hasPermission: false,
            deviceName: "",
            marketName: "",
        });
        return {
            "Ext-App": "/" + oc.appVersionStr + "/" + oc.pkgHost,
            "Ext-Instant-Version": "",
            "Ext-Mobile": "//" + dev.deviceId + "/1/CN",
            "Ext-System": "MI/12.0.0/2/Xiaomi//CHINA+MOBILE/200202/",
            "X-APP": quoteStrict(JSON.stringify(rawXApp)),
            "X-BIZ-PACKAGE": oc.pkgHost,
            "X-BIZ-VERSION": "2.1.27_efe796d_250819_outgoing_dom",
            "X-BusinessSystem": "other",
            "X-Client-Country": "CN",
            "X-Client-Device": dev.deviceId,
            "X-Client-GUID": dev.guid,
            "X-Client-HTOSVersion": "0",
            "X-Client-Locale": "zh_CN",
            "X-Client-Timezone": "Asia/Shanghai",
            "X-Client-package": oc.pkgAccountSdk,
            "X-Context": quoteStrict(JSON.stringify(rawXContext)),
            "X-Device": base64EncodeUtf8(JSON.stringify(rawXDevice)),
            "X-Device-Info": quoteStrict(JSON.stringify(rawXDeviceInfo)),
            "X-From-HT": "true",
            "X-Op-Upgrade": "true",
            "X-SDK": quoteStrict(JSON.stringify(rawXSdk)),
            "X-SDK-TYPE": "open",
            "X-SDK-VERSION": "2.2.2",
            "X-Safety": emptySec,
            "X-Security": emptySec,
            "X-Sys": quoteStrict(JSON.stringify(rawXSys)),
            "X-Sys-TalkBackState": "false",
            "X-System": base64EncodeUtf8(JSON.stringify(rawXSystem)),
            "accept-language": "zh-CN",
        };
    }

    function oppoBuildEnvParamMinimal() {
        const nowMs = Date.now();
        const upMs = Math.floor(Math.random() * 7200000) + 600000;
        const payload = {
            SysInfo: {
                osVersion: "V10.0.11.0",
                romVersion: "V417IR release-keys",
                apiVersion: 31,
                secVersion: "2018-10-01",
                bootloaderVersion: "unknown",
                usbStatus: false,
                curTime: nowMs,
                upTime: upMs,
                activeTime: upMs,
            },
            DevInfo: {
                buildID: "1.0.0.0",
                model: "MI",
                product: "dipper",
                brand: "Xiaomi",
                hwName: "Xiaomi",
                platform: "phone",
            },
            NetInfo: {
                networkType: "",
                cellIP: "",
                isVpn: false,
                vpnIP: "",
            },
            EnvInfo: {
                isRoot: false,
                isVirtual: false,
                vmApp: "",
                hookFrame: false,
                hookMethods: false,
                isFileExist: false,
                OSisDebuggable: false,
                roSecure: 1,
            },
            HardInfo: {
                screenSize: "1600,900",
                screenDpi: 240,
                cpuID: "fp asimd aes pmull sha1 sha2 crc32 atomics,ARMv8 processor rev 1 (aarch64),8,placeholder,null",
                cpuType: "arm64-v8a,armeabi-v7a,armeabi",
                btName: "NOP",
                btMac: null,
            },
            OtherInfo: {
                batteryStatus: "charging",
                batteryPresent: true,
                batteryHealth: 2,
                sdkVersion: "1.1.0",
            },
        };
        return quoteStrict(JSON.stringify(payload));
    }

    function oppoBuildEnvInfoPkg(deviceId) {
        const oc = CHANNEL_COMMON.oppo;
        return JSON.stringify({
            appId: oc.appId,
            deviceId: String(deviceId || ""),
            envParam: oppoBuildEnvParamMinimal(),
            pkgName: oc.pkgAccountSdk,
            pkgNameSign: oc.pkgNameSign,
        });
    }

    function oppoJavaValueToString(value) {
        if (value === null || value === undefined) return "null";
        if (typeof value === "boolean") return value ? "true" : "false";
        if (Array.isArray(value)) return "[" + value.map(oppoJavaValueToString).join(", ") + "]";
        if (isPlainObject(value)) {
            const keys = Object.keys(value).sort();
            return "{" + keys.map((k) => oppoJavaValueToString(k) + "=" + oppoJavaValueToString(value[k])).join(", ") + "}";
        }
        return String(value);
    }

    function oppoSignOpenAccount(fields) {
        const parts = [];
        for (const name of Object.keys(fields || {})) {
            const value = fields[name];
            if (name === "sign" || value === null || value === undefined) continue;
            if (typeof value === "string" && !value.trim()) continue;
            if (Array.isArray(value) && value.length === 0) continue;
            if (isPlainObject(value) && Object.keys(value).length === 0) continue;
            parts.push(name + "=" + oppoJavaValueToString(value) + "&");
        }
        parts.sort((a, b) => {
            const al = a.toLowerCase();
            const bl = b.toLowerCase();
            return al < bl ? -1 : al > bl ? 1 : 0;
        });
        const src = parts.join("");
        const withKey = (!src || src.endsWith("&"))
            ? (src + "key=" + CHANNEL_COMMON.oppo.bizkSecret)
            : (src + "&key=" + CHANNEL_COMMON.oppo.bizkSecret);
        return md5Hex(withKey);
    }

    async function oppoPostOpenAccount(baseUrl, pathStr, dev, payloadFields, extraHeaders) {
        const headers = oppoBuildVipHeaders(dev);
        headers.is_open_account = "true";
        headers.Accept = "application/json";
        headers["X-Protocol-Ver"] = "3.0";
        headers["X-Protocol-Version"] = "3.0";
        headers["Content-Type"] = "application/json; charset=UTF-8";
        for (const drop of ["X-Key", "X-I-V", "X-Security", "X-Safety", "X-Protocol", "X-Session-Ticket"]) {
            delete headers[drop];
        }
        if (isPlainObject(extraHeaders)) Object.assign(headers, extraHeaders);
        const url = baseUrl.replace(/\/+$/, "") + "/" + pathStr.replace(/^\/+/, "");
        const resp = await fetchDirect(url, "POST", headers, JSON.stringify(payloadFields));
        try { return JSON.parse(resp.body || "{}"); } catch (_) { return {}; }
    }

    async function oppoBuildVerifyUrl(dev, param) {
        const oc = CHANNEL_COMMON.oppo;
        const p = isPlainObject(param) ? param : {};
        const fields = {
            mspBizK: String(p.bizk || ""),
            mspBizSec: String(p.bizs || ""),
            appId: String(p.appId || "") || "3574817",
            ssoId: "",
            businessId: String(p.businessId || ""),
            deviceId: "",
            userToken: "",
            processToken: String(p.processToken || ""),
            captchaCode: "",
            envParam: oppoBuildEnvParamMinimal(),
            isBiometricClear: true,
            isLockScreenClear: false,
            validateSdkVersion: "2.2.1",
            duid: dev.guid,
            source: "app",
            bizk: oc.bizk,
            timestamp: Date.now(),
        };
        fields.sign = oppoSignOpenAccount(fields);
        const resp = await oppoPostOpenAccount(oc.authVerifyBase, "api/v2/business/authentication/auth", dev, fields, {
            "X-Sys-TalkBackState": "false",
            "X-BusinessSystem": "other",
            "X-Client-package": oc.pkgHost,
            "Ext-Mobile": "///1/CN",
            "X-Client-DUID": dev.guid,
        });
        const data = isPlainObject(resp.data) ? resp.data : (isPlainObject(resp.result) ? resp.result : {});
        const verifyUrl = String(data.verificationUrl || "");
        if (!verifyUrl) throw new Error("OPPO 获取安全校验页地址失败");
        return verifyUrl;
    }

    async function oppoAuthorizeOpenAccount(dev, idToken) {
        const oc = CHANNEL_COMMON.oppo;
        const fields = {
            bizk: oc.bizk,
            timestamp: Date.now(),
            envInfo: oppoBuildEnvInfoPkg(dev.deviceId),
            accountIdToken: String(idToken),
            bizAppKey: oc.bizAppKey,
        };
        fields.sign = oppoSignOpenAccount(fields);
        return oppoPostOpenAccount(oc.openAccountBase, "api/authorize", dev, fields);
    }

    async function oppoRefreshOpenAccount(dev, loginResp) {
        const oc = CHANNEL_COMMON.oppo;
        const accountToken = isPlainObject(loginResp.accountToken) ? loginResp.accountToken : {};
        const secMap = isPlainObject(loginResp.secondaryTokenMap) ? loginResp.secondaryTokenMap : null;
        const hostSec = secMap && secMap[oc.pkgHost] ? String(secMap[oc.pkgHost]) : "";
        const pkgSignMap = hostSec ? { [oc.pkgHost]: hostSec } : null;
        const fields = {
            bizk: oc.bizk,
            timestamp: Date.now(),
            refreshToken: String(accountToken.refreshToken || ""),
            ssoid: String(loginResp.ssoid || ""),
            primaryToken: String(loginResp.primaryToken || ""),
            packageSignMap: pkgSignMap,
            refreshTicket: String(loginResp.refreshTicket || ""),
            envInfo: oppoBuildEnvInfoPkg(dev.deviceId),
            accessToken: String(accountToken.accessToken || ""),
        };
        fields.sign = oppoSignOpenAccount(fields);
        return oppoPostOpenAccount(oc.openAccountBase, "api/token/refresh", dev, fields);
    }

    function oppoPickSecondaryToken(cred) {
        const oc = CHANNEL_COMMON.oppo;
        const lr = isPlainObject(cred && cred.loginResp) ? cred.loginResp : null;
        const sec1 = lr && isPlainObject(lr.secondaryTokenMap) ? lr.secondaryTokenMap : null;
        const sec2 = isPlainObject(cred && cred.secondaryTokenMap) ? cred.secondaryTokenMap : null;
        if (sec1 && sec1[oc.pkgHost]) return String(sec1[oc.pkgHost]);
        if (sec2 && sec2[oc.pkgHost]) return String(sec2[oc.pkgHost]);
        for (const m of [sec1, sec2]) {
            if (!m) continue;
            const keys = Object.keys(m);
            if (keys.length === 1 && m[keys[0]]) return String(m[keys[0]]);
        }
        return "";
    }

    function oppoBuildGameSdkHeaders(pathStr, queryStr, fullUrl, dev, sdkVer) {
        const oc = CHANNEL_COMMON.oppo;
        const ua = quoteStrict("Xiaomi/M2102K1AC/32/12/unknown/" + sdkVer + "/2401/" + sdkVer);
        const ocs = quoteStrict("Xiaomi/M2102K1AC/32/12/unknown/" + sdkVer + "/unknown/" + sdkVer);
        const tMs = String(Date.now());
        const deviceIdHdr = "///" + dev.vaid;
        const prefix = oc.sign2Oak + oc.sign2Salt + ocs + tMs + deviceIdHdr + pathStr + queryStr;
        const sign = md5Hex(prefix + String(prefix.length) + oc.rsaBlobStoreNew);
        oppoRsqSeq += 1;
        return {
            Accept: "application/json; charset=UTF-8",
            "User-Agent": ua,
            t: tMs,
            id: deviceIdHdr,
            udid: dev.udid,
            oaid: "",
            vaid: dev.vaid,
            MkMixId: "",
            ocs,
            ch: "2401",
            oak: oc.sign2Oak,
            locale: "-;cn",
            rom: "unknown",
            pid: "1001",
            country: "CN",
            sdkversion: String(sdkVer),
            sdkType: "0",
            net: "wifi",
            sign,
            appversion: "2.0.15",
            appid: "OPPO#1001#CN",
            ouidStatus: "false",
            clientTime: tMs,
            ct: tMs,
            h: "900",
            w: "1600",
            rsq: String(oppoRsqSeq),
            extOriginalUrl: fullUrl,
        };
    }

    async function oppoCallGameSdkLogin(pkgName, secondaryToken, dev, sdkVer) {
        const pathStr = "/gamesdk/v2/user/login";
        const queryStr = encodeForm({ adId: "", pkgName, token: secondaryToken });
        const fullUrl = CHANNEL_COMMON.oppo.gameSdkBase + pathStr + "?" + queryStr;
        const resp = await fetchDirect(fullUrl, "GET", oppoBuildGameSdkHeaders(pathStr, queryStr, fullUrl, dev, sdkVer));
        if (Number(resp.statusCode) !== 200) throw new Error("OPPO GameSDK user/login HTTP " + resp.statusCode);
        const j = JSON.parse(resp.body || "{}");
        const userDto = isPlainObject(j.userDto) ? j.userDto : (isPlainObject(j.user_dto) ? j.user_dto : {});
        const rawAccounts = Array.isArray(j.gameAccounts) ? j.gameAccounts : (Array.isArray(j.game_accounts) ? j.game_accounts : []);
        return {
            code: String(j.code !== undefined && j.code !== null ? j.code : ""),
            msg: String(j.msg || ""),
            ticket: String(j.ticket || ""),
            userName: String(userDto.userName || userDto.user_name || ""),
            age: Number(userDto.age || 0) || 0,
            fallbackAccounts: rawAccounts.map((a) => ({
                accountId: String(a.id || a.accountId || ""),
                accountName: String(a.accountName || a.account_name || ""),
                roleName: "",
                loginTime: 0,
            })).filter((a) => a.accountId),
        };
    }

    async function oppoCallGameSdkLatestRole(pkgName, secondaryToken, dev, sdkVer) {
        const pathStr = "/gamesdk/v2/user/account-latest-role";
        const queryStr = encodeForm({ pkgName, token: secondaryToken });
        const fullUrl = CHANNEL_COMMON.oppo.gameSdkBase + pathStr + "?" + queryStr;
        const resp = await fetchDirect(fullUrl, "GET", oppoBuildGameSdkHeaders(pathStr, queryStr, fullUrl, dev, sdkVer));
        if (Number(resp.statusCode) !== 200) throw new Error("OPPO GameSDK latest-role HTTP " + resp.statusCode);
        const j = JSON.parse(resp.body || "{}");
        const rawList = Array.isArray(j.accountMsgDtoList) ? j.accountMsgDtoList : (Array.isArray(j.account_msg_dto_list) ? j.account_msg_dto_list : []);
        const accounts = rawList.map((a) => ({
            accountId: String(a.accountId || a.account_id || a.id || ""),
            accountName: String(a.accountName || a.account_name || ""),
            roleName: String(a.roleName || a.role_name || ""),
            loginTime: Number(a.loginTime || a.login_time || 0) || 0,
        })).filter((a) => a.accountId);
        return {
            code: String(j.code !== undefined && j.code !== null ? j.code : ""),
            msg: String(j.msg || ""),
            accounts,
        };
    }

    function oppoFormatRoleAccounts(accounts) {
        const arr = [];
        const map = {};
        const usedLabels = {};
        let guIndex = 0;
        for (const a of accounts || []) {
            let base = "";
            if (a.accountName && a.accountName.indexOf("GU") === 0) {
                guIndex += 1;
                base = a.roleName ? ("默认账号" + guIndex + " (" + a.roleName + ")") : ("默认账号" + guIndex);
            } else if (a.accountName) {
                base = a.accountName;
            } else if (a.roleName) {
                base = a.roleName;
            } else {
                base = a.accountId;
            }
            const label = usedLabels[base] ? (base + " (" + a.accountId + ")") : base;
            usedLabels[label] = 1;
            map[a.accountId] = label;
            arr.push({ subOpenId: a.accountId, nickName: label });
        }
        return { subAccounts: arr, labelMap: map };
    }

    function oppoBuildInjectScript(dev, gameId) {
        const oc = CHANNEL_COMMON.oppo;
        const ok = (data) => ({ code: 0, msg: "success!", data });
        const methodResults = {
            "accountExternalSdk.getSDKConfig": ok({
                bizk: oc.bizk,
                brand: "other",
                business: oc.pkgHost,
                country: "CN",
                envInfo: JSON.stringify({
                    appId: oc.appId,
                    deviceId: dev.deviceId,
                    envParam: "",
                    pkgName: oc.pkgAccountSdk,
                    pkgNameSign: oc.pkgNameSign,
                }),
            }),
            "vip.getClientContext": ok({
                ColorOsVersion: "0",
                GUID: dev.guid,
                appVersion: 0,
                buzRegion: "",
                deviceId: dev.guid,
                deviceRegion: "CN",
                fromPackageName: oc.pkgHost,
                isHTExp: false,
                language: "zh",
                languageTag: "zh-CN",
                locale: "zh_CN",
                model: "MI",
                openId: dev.guid,
                packagename: oc.pkgHost,
                payApkVersionCode: 0,
                romBuildDisplay: "V417IR release-keys",
                timeZone: "Asia/Shanghai",
            }),
            "account.getCurrentDomain": ok({ domain: oc.openAccountBase }),
            "vip.reportWebLog": ok({}),
            "vip.setClientTitle": ok({}),
            "accountExternalSdk.getSupportThirdLoginTypes": ok({ loginTypes: "[]" }),
            "accountExternalSdk.isOpLogin": { code: 5999, msg: "handleJsApi failed! exception", data: {} },
            "account.getClientHeader": { code: 1, msg: "unsupported operation!", data: {} },
            "vip.setTitle": { code: 1, msg: "unsupported operation!", data: {} },
            "vip.getToken": ok({
                accountName: "",
                classifyByAge: "",
                country: "",
                ssoid: "",
                ssoid_s: "",
                token: "",
                token_s: "",
            }),
            "vip.getHeaderJson": ok(oppoBuildVipHeaders(dev)),
        };
        const safeJson = (v) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
        return "(function(){" +
            "if(window.__neteaseOppoBridge)return;window.__neteaseOppoBridge=1;" +
            "var UA=" + safeJson(oc.webviewUa) + ";" +
            "try{Object.defineProperty(Navigator.prototype,'userAgent',{get:function(){return UA;},configurable:true});}catch(e){try{Object.defineProperty(navigator,'userAgent',{get:function(){return UA;},configurable:true});}catch(e2){}}" +
            "var RES=" + safeJson(methodResults) + ";" +
            "var PANEL=" + safeJson(PANEL_BASE + "?game=" + encodeURIComponent(gameId)) + ";" +
            "var isTop=(window===window.top);" +
            "var obsCb=null,execCb=null,execBiz='',submitting=false,ov=null;" +
            "function sendCb(cb,obj){if(cb===undefined||cb===null||cb===''||cb==='null'||cb==='undefined')return;var s=JSON.stringify(obj);setTimeout(function(){try{if(window.HeytapJsApi&&typeof window.HeytapJsApi.callback==='function')window.HeytapJsApi.callback(String(cb),s);}catch(e){}},0);}" +
            "function toast(msg){if(!msg)return;try{var d=document.createElement('div');d.textContent=msg;d.style.cssText='position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;padding:8px 14px;border-radius:999px;font-size:13px;z-index:2147483647;max-width:85vw;text-align:center;';document.body.appendChild(d);setTimeout(function(){if(d.parentNode)d.parentNode.removeChild(d);},3000);}catch(e){}}" +
            "function closeOv(doRefresh){if(ov&&ov.parentNode)ov.parentNode.removeChild(ov);ov=null;if(doRefresh){try{if(typeof window.onRefresh==='function')window.onRefresh();}catch(e){}}}" +
            "function openOv(url,title){closeOv(false);var w=document.createElement('div');w.style.cssText='position:fixed;inset:0;z-index:2147483646;background:#fff;display:flex;flex-direction:column;';" +
            "var bar=document.createElement('div');bar.style.cssText='height:44px;background:#1d4ed8;color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 12px;font-size:14px;font-family:-apple-system,sans-serif;';" +
            "var sp=document.createElement('span');sp.textContent=title||'OPPO 安全校验';" +
            "var bt=document.createElement('button');bt.textContent='返回';bt.style.cssText='background:rgba(255,255,255,.2);color:#fff;border:0;border-radius:6px;padding:5px 10px;font-size:13px;';" +
            "bt.onclick=function(){if(obsCb){var c=obsCb;obsCb=null;sendCb(c,{code:0,msg:'success!',data:{}});closeOv(false);}else{closeOv(true);}};" +
            "var fr=document.createElement('iframe');fr.src=url;fr.style.cssText='flex:1;width:100%;border:0;';" +
            "bar.appendChild(sp);bar.appendChild(bt);w.appendChild(bar);w.appendChild(fr);document.body.appendChild(w);ov=w;}" +
            "function finishLogin(loginResp){if(submitting)return;submitting=true;toast('正在保存 OPPO 账号与角色...');" +
            "fetch('/__oppo_bridge/complete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({loginResp:loginResp})})" +
            ".then(function(r){return r.json();}).then(function(d){if(d&&d.ok){location.replace(d.redirectUrl||PANEL);}else{submitting=false;toast((d&&d.error)||'OPPO 登录保存失败');}})" +
            ".catch(function(e){submitting=false;toast('请求异常：'+e);});}" +
            "if(isTop){window.addEventListener('message',function(ev){var d=ev&&ev.data;if(!d||!d.__oppoPopupFinish)return;var p=d.param||{};" +
            "if(obsCb){var c=obsCb;obsCb=null;sendCb(c,{code:0,msg:'success!',data:p});closeOv(false);return;}" +
            "var tk=p&&p.data&&p.data.ticket;if(String(p.code)==='200'&&tk&&execCb){var ec=execCb,eb=execBiz;execCb=null;execBiz='';sendCb(ec,{code:0,msg:'success!',data:{businessId:eb,code:'VERIFY_RESULT_CODE_SUCCESS',msg:'success',requestCode:'',ticket:tk}});closeOv(true);return;}" +
            "var op=p&&p.data&&p.data.operate;if(op&&op.operateType==='loginVerify'&&op.operateSuccess&&p.data&&p.data.needResult){closeOv(true);}});}" +
            "window.HeytapNativeApi={getNavBarType:function(){return 0;},invoke:function(method,paramStr,cb){" +
            "var p={};try{if(typeof paramStr==='string'&&paramStr)p=JSON.parse(paramStr);else if(paramStr&&typeof paramStr==='object')p=paramStr;}catch(e){}" +
            "if(method==='vip.makeToast'){toast(p.content||'');sendCb(cb,{code:0,msg:'success!',data:{}});return true;}" +
            "if(method==='vip.openAndObserveWebview'){if(!p.content){sendCb(cb,{code:5999,msg:'content is empty',data:{}});return true;}obsCb=cb;openOv(p.content,'OPPO 验证');return true;}" +
            "if(method==='account.CallMethodExecutor'){execCb=cb;execBiz=String(p.businessId||'');toast('正在拉起安全校验...');" +
            "fetch('/__oppo_bridge/auth_verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)})" +
            ".then(function(r){return r.json();}).then(function(d){if(d&&d.ok&&d.verifyUrl)openOv(d.verifyUrl,'OPPO 安全校验');else toast((d&&d.error)||'安全校验初始化失败');})" +
            ".catch(function(e){toast('安全校验异常：'+e);});return true;}" +
            "if(method==='vip.onFinish'&&!isTop){try{window.top.postMessage({__oppoPopupFinish:true,param:p},'*');}catch(e){}return true;}" +
            "if((method==='vip.onFinish'||method==='accountExternalSdk.setToken')&&isTop){var lr=p.loginResp||p;if(lr&&lr.accountToken&&lr.accountToken.idToken){finishLogin(lr);}sendCb(cb,{code:0,msg:'success!',data:{}});return true;}" +
            "sendCb(cb,RES[method]||{code:-1,msg:'unknown method',data:{}});return true;}};" +
            "})();";
    }

    function oppoInjectHtml(html, dev, gameId) {
        const scriptTag = "<script>" + oppoBuildInjectScript(dev, gameId) + "</script>";
        if (/<head(?:\s[^>]*)?>/i.test(html)) {
            return html.replace(/<head(?:\s[^>]*)?>/i, (m) => m + scriptTag);
        }
        return scriptTag + html;
    }

    function isOppoWebActive(state, url) {
        if (/^https:\/\/id\.heytap\.com\/identify-engine-web(?:[/?#]|$)/i.test(url)) return false;
        if (/^https:\/\/muc\.heytap\.com\/account-external-sdk\/login(?:[?#]|$)/i.test(url)) return true;
        const po = state && state.pendingOppoWeb;
        return Boolean(isPlainObject(po) && Date.now() - Number(po.createdAt || 0) < 600000);
    }

    function oppoIsValidGameLogin(res) {
        return Boolean(res && (!res.code || res.code === "200") && res.ticket);
    }

    async function oppoEnsureGameLogin(state, gid, pkgName, cred, dev, sdkVer, allowRefresh) {
        let curDev = dev;
        let secondaryToken = oppoPickSecondaryToken(cred);
        let loginRes = null;
        let lastErr = null;
        let diag = "cached";
        if (secondaryToken) {
            try { loginRes = await oppoCallGameSdkLogin(pkgName, secondaryToken, curDev, sdkVer); } catch (e) { lastErr = e; }
        }
        if (!oppoIsValidGameLogin(loginRes) && allowRefresh) {
            let refreshResp = null;
            try { refreshResp = await oppoRefreshOpenAccount(curDev, cred.loginResp); } catch (e) { lastErr = e; }
            if (refreshResp && refreshResp.success === true && isPlainObject(refreshResp.data)) {
                const d = refreshResp.data;
                if (isPlainObject(d.secondaryTokenMap) && Object.keys(d.secondaryTokenMap).length > 0) {
                    cred.secondaryTokenMap = Object.assign({}, d.secondaryTokenMap);
                    cred.loginResp.secondaryTokenMap = Object.assign({}, cred.loginResp.secondaryTokenMap || {}, d.secondaryTokenMap);
                }
                if (d.deviceId) {
                    cred.loginResp.deviceId = String(d.deviceId);
                    curDev = ensureOppoDevice(state, gid, cred.loginResp.deviceId);
                }
                secondaryToken = oppoPickSecondaryToken(cred);
                if (secondaryToken) {
                    try {
                        loginRes = await oppoCallGameSdkLogin(pkgName, secondaryToken, curDev, sdkVer);
                        lastErr = null;
                        diag = "rt_ok";
                    } catch (e) { lastErr = e; }
                }
            }
        }
        return { loginRes, secondaryToken, dev: curDev, diag, lastErr };
    }

    async function completeOppoWebLogin(state, gameId, loginResp) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "oppo");
        if (!cfg) throw new Error("当前游戏未配置 OPPO 渠道");
        if (!isPlainObject(loginResp)) throw new Error("OPPO 登录响应为空");
        const idToken = isPlainObject(loginResp.accountToken) ? String(loginResp.accountToken.idToken || "") : "";
        const ssoid = String(loginResp.ssoid || "");
        if (!ssoid) throw new Error("OPPO 登录响应缺少 ssoid");

        let dev = ensureOppoDevice(state, gid, String(loginResp.deviceId || ""));
        if (idToken) {
            const authResp = await oppoAuthorizeOpenAccount(dev, idToken);
            if (!authResp || authResp.success !== true) throw new Error("OPPO OpenAccount 授权失败");
            const serverDevId = isPlainObject(authResp.data) ? String(authResp.data.deviceId || "") : "";
            if (serverDevId) {
                loginResp.deviceId = serverDevId;
                dev = ensureOppoDevice(state, gid, serverDevId);
            }
        }

        const cred = { loginResp, authorized: Boolean(idToken), updatedAt: Date.now() };
        const sdkVer = parseInt(cfg.sdk_version, 10) || 6070105;
        let secondaryToken = oppoPickSecondaryToken(cred);
        if (!idToken && !secondaryToken) throw new Error("OPPO 登录响应缺少 accountToken 与 secondaryTokenMap");
        let displayNick = String(loginResp.userName || loginResp.accountName || ssoid);

        if (secondaryToken && cfg.package_name) {
            const gRes = await oppoEnsureGameLogin(state, gid, cfg.package_name, cred, dev, sdkVer, !idToken);
            dev = gRes.dev;
            secondaryToken = gRes.secondaryToken;
            const loginRes = gRes.loginRes;
            if (!idToken && !oppoIsValidGameLogin(loginRes)) {
                const detail = loginRes
                    ? ("code=" + loginRes.code + (loginRes.msg ? " " + loginRes.msg : ""))
                    : formatErr(gRes.lastErr || "无返回");
                throw new Error("OPPO 游戏换票失败: " + detail);
            }
            if (loginRes) {
                if (loginRes.userName) displayNick = loginRes.userName;
                try {
                    const roleRes = await oppoCallGameSdkLatestRole(cfg.package_name, secondaryToken, dev, sdkVer);
                    const acctList = roleRes.accounts.length > 0 ? roleRes.accounts : loginRes.fallbackAccounts;
                    if (acctList.length > 0) {
                        const fmt = oppoFormatRoleAccounts(acctList);
                        cred.subAccounts = fmt.subAccounts;
                        const sorted = acctList.slice().sort((a, b) => (b.loginTime || 0) - (a.loginTime || 0));
                        const best = sorted[0];
                        cred.chosenAccountId = best.accountId;
                        if (fmt.labelMap[best.accountId]) displayNick = fmt.labelMap[best.accountId];
                    }
                } catch (_) {}
            }
        }

        cred.nick = displayNick;
        const gs = getGameState(state, gid);
        saveChannelCred(gs, "oppo", cred);
        gs.activeMode = "oppo";
        state.panelGame = gid;
        state.pendingOppoWeb = null;
        saveState(state);
        notify((game ? game.name : gid) + " OPPO 登录成功", displayNick, "已切换当前模式为 OPPO");
        return {
            ok: true,
            nick: displayNick,
            redirectUrl: PANEL_BASE + "?game=" + encodeURIComponent(gid) + "&msg=oppo_ok",
        };
    }


    const OPPO_ID_V1 = {
        baseUrl: "https://id-cn.heytap.com",
        signKey: "4iAEb620alQ8s8c8ss8o0K8sS",
        signSecret: "80620774fE983aab1E8C564e3f213b62",
        acAppKey: "CuGsbe6HdAe6vDBHFew2Di",
        rsaPubSpki: "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDpgSW5VkZ6/xvh+wMXezrOokNdiupuvuMj4RVJy44byWDupl4H37z907A26RVdFzMeyLUQB4rsDIaXdxCODlljWW+/K96uF5MsDtOFUBw7VlOclIjcYTv/YDQEul8JoXoOuy1Yf3b5sbTpTuVTcl97tAuLJ8PoGe2K7N3B1eUQqQIDAQAB",
        sceneWeb: "7ZnczV5V9PmYBpMCKTiL",
        sceneAndroidSdk: "99m1eE15MAUPz7pEtMUw",
        captchaAppId: "4060aaa7cc8011b8664cb83cf655c3c0",
        captchaDomain: "https://captcha-sec.heytapmobi.com",
    };

    let _oppoIdRsaPub = null;
    function getOppoIdRsaPub() {
        if (!_oppoIdRsaPub) _oppoIdRsaPub = parseDerRsaSpki(OPPO_ID_V1.rsaPubSpki);
        return _oppoIdRsaPub;
    }

    function createOppoQrSessionCtx(deviceId) {
        const pub = getOppoIdRsaPub();
        const aesKey = randomHex(16);
        const aesIv = randomHex(16);
        const encKey = base64EncodeBytes(rsaOaepSha1Encrypt(new Uint8Array(utf8ToBytes(aesKey)), pub));
        const encIv = base64EncodeBytes(rsaOaepSha1Encrypt(new Uint8Array(utf8ToBytes(aesIv)), pub));
        return {
            deviceId: (typeof deviceId === "string" && deviceId) ? deviceId : randomHex(32),
            traceId: "LG_" + randomHex(32),
            aesKey,
            aesIv,
            encKey,
            encIv,
            createdAt: Date.now(),
        };
    }

    async function oppoIdentityV1Post(ctx, pathStr, bodyObj, extraHeaders) {
        const oc = CHANNEL_COMMON.oppo;
        const plain = JSON.stringify(bodyObj || {});
        const reqTime = String(Date.now());
        const rb = md5Hex(plain);
        const sigStr = "requestBody=" + rb + "&requestTime=" + reqTime + "&signAlgorithm=HMAC1_SK" + OPPO_ID_V1.signKey;
        const sign = hmacSha1Base64(OPPO_ID_V1.signSecret, sigStr);
        const keyBytes = new Uint8Array(utf8ToBytes(ctx.aesKey));
        const ivBytes = new Uint8Array(utf8ToBytes(ctx.aesIv));
        const encData = base64EncodeBytes(aes128CtrCrypt(new Uint8Array(utf8ToBytes(plain)), keyBytes, ivBytes));
        const payload = JSON.stringify(ctx.encKey + "." + ctx.encIv + "." + encData);
        const headers = Object.assign({
            "Content-Type": "application/json;charset=UTF-8",
            Accept: "application/json",
            "X-Envelope-Version": "V1",
            "X-Sign-Key": OPPO_ID_V1.signKey,
            "X-Sign": sign,
            "X-RequestTime": reqTime,
            "X-App-AcAppKey": OPPO_ID_V1.acAppKey,
            "X-App-DeviceId": ctx.deviceId,
            "X-App-FromHT": "true",
            "X-App-OverseaClient": "false",
            "X-App-TraceId": ctx.traceId,
            "X-Biz-AppKey": oc.bizAppKey,
            "X-Device-Brand": "OPPO",
            "X-Device-ClientType": "WEB",
            "X-Web-Client-Type": "pc",
            "X-Timezone": "GMT+8",
            "Accept-Language": "zh-CN",
        }, extraHeaders || {});
        const resp = await fetchDirect(OPPO_ID_V1.baseUrl + pathStr, "POST", headers, payload);
        const raw = String(resp.body || "").trim();
        if (!raw) throw new Error("OPPO 扫码接口空响应 HTTP " + resp.statusCode);
        if (raw.charAt(0) === "{") {
            return JSON.parse(raw);
        }
        const decBytes = aes128CtrCrypt(base64DecodeBytes(raw), keyBytes, ivBytes);
        return JSON.parse(bytesToUtf8(decBytes));
    }

    async function startOppoQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "oppo");
        if (!cfg) return { ok: false, error: "当前游戏未配置 OPPO 渠道" };
        const dev = ensureOppoDevice(state, gid, "");
        const ctx = createOppoQrSessionCtx(dev.guidUuid);
        const res = await oppoIdentityV1Post(ctx, "/identity/v1/authn/scan-code/generate-qrcode", { appId: "usercenter-web" });
        const d = res && res.data;
        const webFallback = PANEL_PATH + "/start/oppo?game=" + encodeURIComponent(gid);
        if (!res || Number(res.code) !== 200 || !d || !d.qid || !d.qrcodeUrl) {
            const msg = (res && res.error && res.error.message) || ("code=" + (res && res.code));
            return { ok: false, error: "OPPO 二维码获取失败：" + msg, webUrl: webFallback, webLabel: "网页登录" };
        }
        const gs = getGameState(state, gid);
        gs.pendingQr.oppo = Object.assign(ctx, { qid: String(d.qid) });
        saveState(state);
        return {
            ok: true,
            kind: "img",
            qrImg: String(d.qrcodeUrl),
            webUrl: webFallback,
            webLabel: "网页登录",
            tip: "请使用手机，进入“设置-账号”扫码登录",
        };
    }

    function oppoExtractErr(res, fallback) {
        const m = res && res.error && res.error.message;
        const c = res && res.code !== undefined ? String(res.code) : "";
        return (m ? String(m) : fallback) + (c ? " (code=" + c + ")" : "");
    }

    async function pollOppoQr(state, gameId, captchaCode, verifyTicket, verifyProcessToken) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "oppo");
        const gs = getGameState(state, gid);
        const p = gs.pendingQr.oppo;
        if (!cfg || !p || !p.qid || !p.aesKey) return { status: "expired", msg: "请先生成二维码" };

        const oc = CHANNEL_COMMON.oppo;
        const sdkHeaders = {
            "X-Biz-AppId": oc.appId,
            "X-App-HostPackage": oc.pkgHost,
            "X-Biz-Package": oc.pkgHost,
            "X-Biz-Version": "2.1.27_efe796d_250819_outgoing_dom",
            "X-Sdk-Type": "open",
            "X-Sdk-Version": "2.2.2",
            "X-Protocol-Version": "3.0",
            "X-App": JSON.stringify({
                appPackage: oc.pkgHost,
                hostPackage: oc.pkgHost,
                appVersion: oc.appVersion,
                ucPackage: oc.pkgAccountSdk,
                fromHT: "true",
            }),
        };

        const vt = typeof verifyTicket === "string" ? verifyTicket.trim() : "";
        let processToken = "";
        let ticket = "";

        if (vt) {
            processToken = String((typeof verifyProcessToken === "string" && verifyProcessToken.trim()) || p.processToken || "").trim();
            if (!processToken) {
                delete gs.pendingQr.oppo;
                saveState(state);
                return { status: "expired", msg: "二次验证会话已过期，请重新扫码" };
            }
            ticket = vt;
            const judgeHeaders = p.usedSdkHeaders ? sdkHeaders : {};
            const judgeRes = await oppoIdentityV1Post(p, "/completion/v1/redirect-judge", {
                reRegister: false,
                processToken,
                ticket,
            }, judgeHeaders);
            if (!judgeRes || Number(judgeRes.code) !== 200) {
                delete gs.pendingQr.oppo;
                saveState(state);
                return { status: "error", msg: "OPPO 扫码确认失败 [completion]: " + oppoExtractErr(judgeRes, "流程校验失败") };
            }
            if (isPlainObject(judgeRes.data)) {
                if (judgeRes.data.ticket) ticket = String(judgeRes.data.ticket);
                if (judgeRes.data.completionUrl && !judgeRes.data.loginInterceptGuide) {
                    delete gs.pendingQr.oppo;
                    saveState(state);
                    return { status: "error", msg: "OPPO 账号需补全信息，请点击下方「网页登录」完成" };
                }
            }
        } else {
            const cap = typeof captchaCode === "string" ? captchaCode.trim() : "";
            if (!p.confirmed || !cap) {
                const stRes = await oppoIdentityV1Post(p, "/identity/v1/authn/scan-code/check-qrcode", { qid: p.qid });
                if (!stRes || Number(stRes.code) !== 200 || !isPlainObject(stRes.data)) {
                    return { status: "error", msg: "OPPO 扫码状态查询失败：" + oppoExtractErr(stRes, "未知错误") };
                }
                const st = String(stRes.data.qrCodeStatus || "");
                if (st === "INITIAL") return { status: "pending" };
                if (st === "SCANNED") return { status: "scanned" };
                if (st === "EXPIRED" || st === "INVALID" || st === "CANCELED_LOGIN" || st === "CANCELED_AUTHORIZE") {
                    delete gs.pendingQr.oppo;
                    saveState(state);
                    return { status: "expired", msg: st.indexOf("CANCELED") === 0 ? "已取消扫码登录" : "二维码已过期，请重新生成" };
                }
                if (st !== "CONFIRMED") return { status: "pending", code: st };
                p.confirmed = true;
                saveState(state);
            }

            const buildCheckBody = (sceneId) => {
                const body = {
                    accountId: p.qid,
                    sceneId,
                    fromRegisterPage: false,
                    deviceToken: "{}",
                };
                if (cap) {
                    body.captchaCode = cap;
                    body.captchaAppId = OPPO_ID_V1.captchaAppId;
                }
                return body;
            };

            const needCap = () => {
                p.confirmed = true;
                saveState(state);
                return {
                    status: "need_captcha",
                    captchaAppId: OPPO_ID_V1.captchaAppId,
                    captchaDomain: OPPO_ID_V1.captchaDomain,
                    msg: cap ? "滑块校验未通过，请重试" : "OPPO 触发安全校验，请完成下方滑块验证",
                    tip: "验证通过后将自动登录，无需重新扫码",
                };
            };

            let usedSdkHeaders = false;
            let usedSceneId = OPPO_ID_V1.sceneWeb;
            let checkRes = await oppoIdentityV1Post(
                p,
                "/identity/v1/authn/check",
                buildCheckBody(OPPO_ID_V1.sceneWeb),
                { "X-Validation-Method": "scan" }
            );
            if (!checkRes || Number(checkRes.code) !== 200 || !checkRes.data || !checkRes.data.processToken) {
                if (checkRes && Number(checkRes.code) === 101001) return needCap();
                const retryRes = await oppoIdentityV1Post(
                    p,
                    "/identity/v1/authn/check",
                    buildCheckBody(OPPO_ID_V1.sceneAndroidSdk),
                    Object.assign({ "X-Validation-Method": "scan" }, sdkHeaders)
                );
                if (retryRes && Number(retryRes.code) === 200 && retryRes.data && retryRes.data.processToken) {
                    checkRes = retryRes;
                    usedSdkHeaders = true;
                    usedSceneId = OPPO_ID_V1.sceneAndroidSdk;
                } else if (retryRes && Number(retryRes.code) === 101001) {
                    return needCap();
                } else {
                    delete gs.pendingQr.oppo;
                    saveState(state);
                    return { status: "error", msg: "OPPO 扫码校验失败 [check]: " + oppoExtractErr(checkRes, "无 processToken") };
                }
            }
            processToken = String(checkRes.data.processToken);

            const valHeaders = usedSdkHeaders
                ? Object.assign({ "X-Validation-Method": "scan" }, sdkHeaders)
                : { "X-Validation-Method": "scan" };
            const valRes = await oppoIdentityV1Post(p, "/identity/v1/authn/validate", {
                validateParam: {},
                processToken,
            }, valHeaders);
            if (!valRes || Number(valRes.code) !== 200 || !isPlainObject(valRes.data) || !valRes.data.ticket) {
                const vd = isPlainObject(valRes && valRes.data) ? valRes.data : null;
                if (valRes && Number(valRes.code) === 200 && vd && vd.verificationUrl) {
                    p.confirmed = true;
                    p.processToken = processToken;
                    p.sceneId = usedSceneId;
                    p.usedSdkHeaders = usedSdkHeaders;
                    saveState(state);
                    const verifyOrigin = "https://id.heytap.com";
                    const verifyUrl = verifyOrigin + "/identify-engine-web?sceneId=" + encodeURIComponent(usedSceneId) +
                        "&bizAppKey=" + encodeURIComponent(oc.bizAppKey) +
                        "&region=CN&processToken=" + encodeURIComponent(processToken);
                    return {
                        status: "need_verify",
                        verifyUrl,
                        verifyOrigin,
                        msg: "OPPO 触发二次安全校验，请在弹出的验证页中完成验证",
                        tip: "验证通过后将自动登录，无需重新扫码",
                    };
                }
                delete gs.pendingQr.oppo;
                saveState(state);
                if (valRes && Number(valRes.code) === 200 && vd) {
                    if (vd.accountStatus && vd.accountStatus !== "NORMAL") {
                        return { status: "error", msg: "OPPO 账号状态异常 (" + String(vd.accountStatus) + ")，请改用「网页登录」查看" };
                    }
                    if (vd.registered === false) {
                        return { status: "error", msg: "该 OPPO 账号未完成注册，请先在网页端登录" };
                    }
                    return { status: "error", msg: "OPPO 扫码确认失败 [validate]: 无 ticket (keys=" + Object.keys(vd).join(",") + ")" };
                }
                return { status: "error", msg: "OPPO 扫码确认失败 [validate]: " + oppoExtractErr(valRes, "无 ticket") };
            }
            ticket = String(valRes.data.ticket);
        }

        const loginRes = await oppoIdentityV1Post(p, "/identity/v1/authn/login", {
            packages: [oc.pkgHost],
            processToken,
            ticket,
        }, sdkHeaders);
        if (!loginRes || Number(loginRes.code) !== 200 || !isPlainObject(loginRes.data)) {
            delete gs.pendingQr.oppo;
            saveState(state);
            return { status: "error", msg: "OPPO 扫码换票失败 [login]: " + oppoExtractErr(loginRes, "无数据") };
        }
        const lr = loginRes.data;
        const hasIdToken = isPlainObject(lr.accountToken) && Boolean(lr.accountToken.idToken);
        const hasSecMap = isPlainObject(lr.secondaryTokenMap) && Object.keys(lr.secondaryTokenMap).some((k) => Boolean(lr.secondaryTokenMap[k]));
        if (!lr.ssoid || (!hasIdToken && !hasSecMap)) {
            delete gs.pendingQr.oppo;
            saveState(state);
            return { status: "error", msg: "OPPO 扫码返回字段异常: keys=" + Object.keys(lr).join(",") };
        }
        const done = await completeOppoWebLogin(state, gid, lr);
        delete gs.pendingQr.oppo;
        saveState(state);
        return { status: "ok", nick: done.nick };
    }

    async function prepareOppoSession(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "oppo");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "oppo");
        if (!cfg || !c || !isPlainObject(c.loginResp) || !cfg.package_name) return null;

        const cred = Object.assign({}, c);
        const loginResp = Object.assign({}, c.loginResp);
        cred.loginResp = loginResp;
        const sdkVer = parseInt(cfg.sdk_version, 10) || 6070105;
        let dev = ensureOppoDevice(state, gid, String(loginResp.deviceId || ""));
        const gRes = await oppoEnsureGameLogin(state, gid, cfg.package_name, cred, dev, sdkVer, true);
        dev = gRes.dev;
        const secondaryToken = gRes.secondaryToken;
        const loginRes = gRes.loginRes;
        const diag = gRes.diag;
        if (!oppoIsValidGameLogin(loginRes)) return null;

        const roleRes = await oppoCallGameSdkLatestRole(cfg.package_name, secondaryToken, dev, sdkVer);
        const acctList = roleRes.accounts.length > 0 ? roleRes.accounts : loginRes.fallbackAccounts;
        if (acctList.length === 0) return null;

        const fmt = oppoFormatRoleAccounts(acctList);
        cred.subAccounts = fmt.subAccounts;
        const preferred = String(cred.chosenAccountId || "");
        const sorted = acctList.slice().sort((a, b) => (b.loginTime || 0) - (a.loginTime || 0));
        const chosen = acctList.find((a) => a.accountId === preferred) || sorted[0];
        cred.chosenAccountId = chosen.accountId;
        cred.nick = fmt.labelMap[chosen.accountId] || loginRes.userName || chosen.accountId;
        cred.updatedAt = Date.now();
        saveChannelCred(gs, "oppo", cred);
        saveState(state);

        const extraDataStr = JSON.stringify({ adv_channel: "0", adid: "0" });
        const realnameStr = JSON.stringify({ realname_type: 0, age: loginRes.age || 0 });
        return {
            channel: "oppo",
            loginChannel: "oppo",
            appChannel: "oppo",
            sdkVersion: String(sdkVer),
            uid: chosen.accountId,
            session: loginRes.ticket,
            escapeSlash: true,
            extraReq: {
                is_unisdk_guest: 0,
                get_access_token: "1",
                extra_data: extraDataStr,
                realname: realnameStr,
            },
            extraSeed: {
                extra_data: extraDataStr,
                realname: realnameStr,
            },
            diag,
        };
    }

    // ── Channel 5b: OPPO Handlers (Shadowrocket) ──────────────

    function handleOppoBridgeRequest(subPath) {
        const rawBody = typeof $request.body === "string" ? $request.body : "";
        writeTransientSlot(OPPO_BRIDGE_SLOT_KEY, {
            subPath: String(subPath || ""),
            body: rawBody,
            ts: Date.now(),
        });
        const reqHdrs = Object.assign({}, $request.headers || {});
        for (const k of Object.keys(reqHdrs)) {
            if (/^(?:content-length|content-type)$/i.test(k)) delete reqHdrs[k];
        }
        reqHdrs["Content-Type"] = "application/json; charset=utf-8";
        reqHdrs["Content-Length"] = "2";
        return doneOnce({ headers: reqHdrs, body: "{}" });
    }

    async function handleOppoBridgeResponse(subPath) {
        const state = loadState();
        const gid = resolveGameId((isPlainObject(state.pendingOppoWeb) && state.pendingOppoWeb.gameId) || state.redirectGame || state.panelGame);
        let rawBody = "";
        const slotRaw = consumeTransientSlot(OPPO_BRIDGE_SLOT_KEY);
        if (slotRaw) {
            try {
                const slot = JSON.parse(slotRaw);
                if (isPlainObject(slot) && Date.now() - Number(slot.ts || 0) < 60000 && typeof slot.body === "string") {
                    rawBody = slot.body;
                }
            } catch (_) {}
        }
        if (!rawBody && typeof $request.body === "string") rawBody = $request.body;
        let body = {};
        try { body = JSON.parse(rawBody || "{}"); } catch (_) {}
        try {
            if (subPath === "/auth_verify") {
                const dev = ensureOppoDevice(state, gid, "");
                const verifyUrl = await oppoBuildVerifyUrl(dev, body);
                return jsonResponseReply(200, { ok: true, verifyUrl });
            }
            if (subPath === "/complete") {
                const res = await completeOppoWebLogin(state, gid, body.loginResp || body);
                return jsonResponseReply(200, res);
            }
            return jsonResponseReply(404, { ok: false, error: "not_found" });
        } catch (err) {
            return jsonResponseReply(200, { ok: false, error: formatErr(err) });
        }
    }

    function handleOppoWebRequest(url) {
        const state = loadState();
        if (!isOppoWebActive(state, url) || OPPO_STATIC_RE.test(url)) {
            return doneOnce({});
        }
        const reqHdrs = Object.assign({}, $request.headers || {});
        for (const k of Object.keys(reqHdrs)) {
            if (/^(?:user-agent|if-none-match|if-modified-since)$/i.test(k)) delete reqHdrs[k];
        }
        reqHdrs["User-Agent"] = CHANNEL_COMMON.oppo.webviewUa;
        return doneOnce({ headers: reqHdrs });
    }

    function handleOppoWebResponse(url) {
        const state = loadState();
        if (!isOppoWebActive(state, url) || OPPO_STATIC_RE.test(url)) {
            return doneOnce({});
        }
        const status = getResponseStatus($response);
        const ct = String(getHeader($response.headers, "Content-Type") || "").toLowerCase();
        if (status !== 200 || ct.indexOf("text/html") === -1 || typeof $response.body !== "string") {
            return doneOnce({});
        }
        const po = state.pendingOppoWeb;
        const gid = resolveGameId((isPlainObject(po) && po.gameId) || state.redirectGame || state.panelGame);
        const dev = ensureOppoDevice(state, gid, "");
        const cleanedHdrs = Object.assign({}, $response.headers || {});
        for (const k of Object.keys(cleanedHdrs)) {
            if (/^(?:x-frame-options|content-security-policy|content-security-policy-report-only|content-length|content-encoding|transfer-encoding)$/i.test(k)) {
                delete cleanedHdrs[k];
            }
        }
        const injected = oppoInjectHtml($response.body, dev, gid);
        cleanedHdrs["Content-Length"] = String(utf8ToBytes(injected).length);
        return doneOnce({ headers: cleanedHdrs, body: injected });
    }

    // ── Channel 6: MyApp (WeChat) ─────────────────────────────

    function ysdkSig(ts) {
        return md5Hex(String(ts) + CHANNEL_COMMON.myapp.sigMagic);
    }

    async function startMyAppQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "myapp");
        if (!cfg) return { ok: false, error: "当前游戏未配置应用宝渠道" };
        const gs = getGameState(state, gid);
        const ts = String(Date.now());
        const sig = ysdkSig(ts);
        const r1 = await fetchDirect(
            "https://ysdk.qq.com/auth/wx_scan_code_login?" + encodeForm({
                noncestr: "netease-all-" + ts,
                scope: "snsapi_userinfo,snsapi_friend,snsapi_message",
                wx_appid: cfg.wx_app_id,
                loginplatform: "2",
                sig,
                appid: cfg.wx_app_id,
                timestamp: ts,
            }),
            "GET", {}
        );
        const j1 = JSON.parse(r1.body || "{}");
        if (Number(r1.statusCode) !== 200 || Number(j1.ret) !== 0) {
            return { ok: false, error: "微信扫码初始化失败 ret=" + j1.ret };
        }
        delete j1.msg;
        delete j1.ret;
        const r2 = await fetchDirect("https://open.weixin.qq.com/connect/sdk/qrconnect?" + encodeForm(j1), "GET", {});
        const j2 = JSON.parse(r2.body || "{}");
        const qrB64 = j2.qrcode && j2.qrcode.qrcodebase64;
        if (!qrB64 || !j2.uuid) {
            return { ok: false, error: "获取微信二维码失败" };
        }
        gs.pendingQr.myapp = { uuid: String(j2.uuid), ts, sig, createdAt: Date.now() };
        saveState(state);
        return {
            ok: true,
            kind: "img",
            qrImg: "data:image/png;base64," + qrB64,
            tip: "请使用另一台设备的微信扫码登录",
        };
    }

    async function pollMyAppQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "myapp");
        const gs = getGameState(state, gid);
        const p = gs.pendingQr.myapp;
        if (!cfg || !p || !p.uuid) return { status: "expired", msg: "请先生成二维码" };
        const resp = await fetchDirect(
            "https://long.open.weixin.qq.com/connect/l/qrconnect?f=json&uuid=" + quoteStrict(p.uuid),
            "GET", {}
        );
        let poll = {};
        try { poll = JSON.parse(resp.body || "{}"); } catch (_) {}
        const errCode = String(poll.wx_errcode || "");
        if (errCode === "403") {
            delete gs.pendingQr.myapp;
            saveState(state);
            return { status: "error", msg: "用户已取消授权" };
        }
        if (errCode === "402") {
            delete gs.pendingQr.myapp;
            saveState(state);
            return { status: "expired", msg: "二维码已过期" };
        }
        if (!poll.wx_code) {
            return { status: errCode === "404" ? "scanned" : "pending", code: errCode };
        }

        const r3 = await fetchDirect(
            "https://ysdk.qq.com/auth/wx_verify_code?" + encodeForm({
                channel: "00000000",
                code: String(poll.wx_code),
                offerid: cfg.offer_id,
                platform: "desktop_m_wechat",
                client_hope_switch: "1",
                wx_appid: cfg.wx_app_id,
                version: cfg.sdk_version,
                sig: p.sig,
                anti_hope_switch: "1",
                appid: cfg.wx_app_id,
                timestamp: p.ts,
            }),
            "GET", {}
        );
        const v = JSON.parse(r3.body || "{}");
        if (Number(r3.statusCode) !== 200 || Number(v.ret) !== 0 || !v.openid || !v.atk) {
            return { status: "error", msg: "微信校验失败 ret=" + v.ret };
        }

        let nick = String(v.openid).slice(0, 10);
        try {
            const uResp = await fetchDirect(
                "https://api.weixin.qq.com/sns/userinfo?access_token=" + quoteStrict(v.atk) + "&openid=" + quoteStrict(v.openid),
                "GET", {}
            );
            const uJson = JSON.parse(uResp.body || "{}");
            if (uJson.nickname) nick = String(uJson.nickname);
        } catch (_) {}

        saveChannelCred(gs, "myapp", {
            openid: String(v.openid),
            atk: String(v.atk),
            rtk: String(v.rtk || ""),
            atkExpire: Number(v.atk_expire || 7200),
            issuedAt: Math.floor(Date.now() / 1000),
            pf: String(v.pf || ""),
            pfKey: String(v.pfKey || ""),
            nick,
            updatedAt: Date.now(),
        });
        delete gs.pendingQr.myapp;
        gs.activeMode = "myapp";
        saveState(state);
        notify((game ? game.name : gid) + " 应用宝(微信) 登录成功", nick, "已切换当前模式为应用宝");
        return { status: "ok", nick };
    }

    async function prepareMyAppSession(state, gameId, forceRefresh) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "myapp");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "myapp");
        if (!cfg || !c || !c.openid || !c.atk) return null;
        const cred = Object.assign({}, c);
        const now = Math.floor(Date.now() / 1000);
        let diag = "cached";

        let valid = !forceRefresh && (cred.issuedAt + cred.atkExpire > now + 120);
        if (!valid && cred.rtk) {
            try {
                const resp = await fetchDirect(
                    "https://api.weixin.qq.com/sns/oauth2/refresh_token?" + encodeForm({
                        appid: cfg.wx_app_id,
                        grant_type: "refresh_token",
                        refresh_token: cred.rtk,
                    }),
                    "GET", {}
                );
                const d = JSON.parse(resp.body || "{}");
                if (d.access_token && d.refresh_token && !d.errcode) {
                    cred.atk = String(d.access_token);
                    cred.rtk = String(d.refresh_token);
                    if (d.openid) cred.openid = String(d.openid);
                    cred.atkExpire = Number(d.expires_in || 7200);
                    cred.issuedAt = now;
                    cred.updatedAt = Date.now();
                    saveChannelCred(gs, "myapp", cred);
                    saveState(state);
                    diag = "rt_ok";
                }
            } catch (_) {}
        }
        if (forceRefresh && diag === "cached" && !cred.rtk && cred.atk && cred.openid) {
            try {
                const resp = await fetchDirect(
                    "https://api.weixin.qq.com/sns/auth?" + encodeForm({
                        access_token: cred.atk,
                        openid: cred.openid,
                    }),
                    "GET", {}
                );
                const d = JSON.parse(resp.body || "{}");
                if (Number(d.errcode) === 0) diag = "wx_auth_ok";
            } catch (_) {}
        }

        const extraDataStr = JSON.stringify({
            login_type: 8,
            session_id: "hy_gameid",
            session_type: "wc_actoken",
            openid: cred.openid,
            openkey: cred.atk,
            pf: cred.pf || "",
            pfkey: cred.pfKey || "",
            zoneid: "1",
        });

        return {
            channel: "myapp",
            sdkVersion: cfg.sdk_version,
            uid: cred.openid,
            session: cred.atk,
            escapeSlash: true,
            extraReq: {
                is_unisdk_guest: 0,
                get_access_token: "1",
                extra_data: extraDataStr,
                realname: JSON.stringify({ realname_type: 0, age: 22 }),
            },
            extraSeed: {
                extra_data: extraDataStr,
                realname: JSON.stringify({ realname_type: 0, age: 22 }),
            },
            diag,
        };
    }

    // ── Channel 6b: MyApp (QQ) ────────────────────────────────

    function qqHash33(str) {
        let e = 0;
        const s = String(str || "");
        for (let i = 0; i < s.length; i++) {
            e = (e + (e << 5) + s.charCodeAt(i)) | 0;
        }
        return e & 0x7fffffff;
    }

    function qqGtk(skey) {
        let h = 5381;
        const s = String(skey || "");
        for (let i = 0; i < s.length; i++) {
            h = (h + (h << 5) + s.charCodeAt(i)) | 0;
        }
        return h & 0x7fffffff;
    }

    function decodeJsEscapes(str) {
        return String(str || "")
            .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
            .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
            .replace(/\\\//g, "/");
    }

    function qqMergeCookies(jar, headers) {
        const out = Object.assign({}, jar || {});
        if (!headers) return out;
        for (const k of Object.keys(headers)) {
            if (k.toLowerCase() !== "set-cookie") continue;
            const raw = headers[k];
            const items = Array.isArray(raw) ? raw : String(raw).split(/,\s*(?=[^;,=\s]+=)/);
            for (const item of items) {
                const first = String(item).split(";")[0];
                const eq = first.indexOf("=");
                if (eq <= 0) continue;
                const name = first.slice(0, eq).trim();
                const val = first.slice(eq + 1).trim();
                if (name && val) out[name] = val;
            }
        }
        return out;
    }

    function parsePtuiCb(text) {
        const m = /ptuiCB\s*\(([\s\S]*?)\)\s*;?/.exec(String(text || ""));
        if (!m) return null;
        const args = [];
        const re = /'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"/g;
        let hit;
        while ((hit = re.exec(m[1])) !== null) {
            args.push(decodeJsEscapes(hit[1] !== undefined ? hit[1] : hit[2]));
        }
        return args;
    }

    function extractQqOAuthResult(text) {
        const s = decodeJsEscapes(String(text || "")).replace(/&amp;/g, "&");
        const codeMatch = /(?:auth|https?):\/\/[^\s"'<>]*tauth\.qq\.com[^\s"'<>]*[?&]code=[^\s"'<>]+/i.exec(s);
        if (codeMatch) {
            const url = codeMatch[0];
            const qIdx = url.indexOf("?");
            const q = parseQuery(qIdx >= 0 ? url.slice(qIdx + 1).split("#")[0] : "");
            if (q.code) {
                return {
                    flow: "code",
                    code: String(q.code),
                    pf: String(q.pf || ""),
                    pfkey: String(q.pfkey || ""),
                };
            }
        }
        const impMatch = /https?:\/\/imgcache\.qq\.com\/open\/connect\/widget\/mobile\/login\/proxy\.htm#[^\s"'<>]+/i.exec(s);
        if (impMatch) {
            const url = impMatch[0];
            const hIdx = url.indexOf("#");
            const frag = parseQuery(hIdx >= 0 ? url.slice(hIdx + 1) : "");
            if (frag.access_token && frag.openid) {
                return {
                    flow: "implicit",
                    accessToken: String(frag.access_token),
                    openid: String(frag.openid),
                    payToken: String(frag.pay_token || ""),
                    expiresIn: Number(frag.expires_in || 7200) || 7200,
                };
            }
        }
        return null;
    }

    function resolveRelativeUrl(baseUrl, loc) {
        const target = String(loc || "").trim();
        if (!target) return "";
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
        const m = /^(https?:\/\/[^/?#]+)/i.exec(String(baseUrl || ""));
        if (!m) return target;
        if (target.startsWith("//")) return (m[1].startsWith("https:") ? "https:" : "http:") + target;
        if (target.startsWith("/")) return m[1] + target;
        const dir = String(baseUrl || "").split(/[?#]/)[0].replace(/[^/]*$/, "");
        return dir + target;
    }

    function extractHtmlRedirectUrl(body, baseUrl) {
        const s = decodeJsEscapes(String(body || "")).replace(/&amp;/g, "&");
        const patterns = [
            /(?:window\.|top\.|self\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i,
            /(?:window\.|top\.|self\.)?location\.replace\s*\(\s*["']([^"']+)["']\s*\)/i,
            /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]+url\s*=\s*([^"'>\s]+)/i,
        ];
        for (const re of patterns) {
            const m = re.exec(s);
            if (m && m[1]) {
                const u = resolveRelativeUrl(baseUrl, m[1]);
                if (u && u !== baseUrl) return u;
            }
        }
        return "";
    }

    async function resolveQqOAuthFromRedirect(sigUrl, initCookies, cfg, pending) {
        const ua = CHANNEL_COMMON.myapp.qqUa;
        let jar = Object.assign({}, initCookies || {});
        let curUrl = String(sigUrl || "").trim();
        let prevUrl = String((pending && pending.xloginUrl) || "https://xui.ptlogin2.qq.com/");

        for (let hop = 0; hop < 6 && curUrl; hop++) {
            const direct = extractQqOAuthResult(curUrl);
            if (direct) return direct;
            if (!/^https?:\/\//i.test(curUrl)) break;
            if ((jar.p_skey || jar.skey) && /^https?:\/\/connect\.qq\.com(?:\/|$|\?)/i.test(curUrl)) break;

            let resp;
            try {
                resp = await fetchDirect(curUrl, "GET", {
                    "User-Agent": ua,
                    Referer: prevUrl,
                    Cookie: serializeCookies(jar),
                });
            } catch (err) {
                if (jar.p_skey || jar.skey) break;
                throw err;
            }
            jar = qqMergeCookies(jar, resp.headers);

            const loc = getHeader(resp.headers, "Location");
            if (loc) {
                const resolvedLoc = resolveRelativeUrl(curUrl, loc);
                const locRes = extractQqOAuthResult(resolvedLoc);
                if (locRes) return locRes;
                prevUrl = curUrl;
                curUrl = resolvedLoc;
                continue;
            }

            const body = String(resp.body || "");
            const bodyRes = extractQqOAuthResult(body);
            if (bodyRes) return bodyRes;

            const nextUrl = extractHtmlRedirectUrl(body, curUrl);
            if (nextUrl) {
                const nextRes = extractQqOAuthResult(nextUrl);
                if (nextRes) return nextRes;
                prevUrl = curUrl;
                curUrl = nextUrl;
                continue;
            }

            const formMatch = /<form[^>]+action\s*=\s*["']([^"']*authorize[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i.exec(body);
            if (formMatch) {
                const actionUrl = resolveRelativeUrl(curUrl, formMatch[1].replace(/&amp;/g, "&"));
                const fields = {};
                const inpRe = /<input[^>]+>/gi;
                let inp;
                while ((inp = inpRe.exec(formMatch[2])) !== null) {
                    const nm = /name\s*=\s*["']([^"']+)["']/i.exec(inp[0]);
                    const vm = /value\s*=\s*["']([^"']*)["']/i.exec(inp[0]);
                    if (nm && nm[1]) fields[nm[1]] = vm ? vm[1] : "";
                }
                if (!fields.g_tk && (jar.p_skey || jar.skey)) fields.g_tk = String(qqGtk(jar.p_skey || jar.skey));
                const postResp = await fetchDirect(actionUrl, "POST", {
                    "User-Agent": ua,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Referer: curUrl,
                    Cookie: serializeCookies(jar),
                }, encodeForm(fields));
                jar = qqMergeCookies(jar, postResp.headers);
                const pLoc = getHeader(postResp.headers, "Location");
                const pRes = extractQqOAuthResult(pLoc || "") || extractQqOAuthResult(postResp.body || "");
                if (pRes) return pRes;
                if (pLoc && /^https?:\/\//i.test(pLoc)) {
                    prevUrl = actionUrl;
                    curUrl = pLoc;
                    continue;
                }
            }
            break;
        }

        if (jar.p_skey || jar.skey) {
            const postResp = await fetchDirect("https://graph.qq.com/oauth2.0/authorize", "POST", {
                "User-Agent": ua,
                "Content-Type": "application/x-www-form-urlencoded",
                Referer: (pending && pending.mAuthUrl) || "https://openmobile.qq.com/",
                Cookie: serializeCookies(jar),
            }, encodeForm({
                response_type: "code",
                client_id: cfg.offer_id,
                redirect_uri: "auth://tauth.qq.com/",
                scope: "all",
                state: "",
                switch: "",
                from_ptlogin: "1",
                src: "1",
                update_auth: "1",
                g_tk: String(qqGtk(jar.p_skey || jar.skey)),
                auth_time: String(Date.now()),
                ui: randomUuid(),
            }));
            const fLoc = getHeader(postResp.headers, "Location");
            const fRes = extractQqOAuthResult(fLoc || "") || extractQqOAuthResult(postResp.body || "");
            if (fRes) return fRes;
        }
        return null;
    }

    async function exchangeMyAppQqCode(cfg, code, pf, pfkey) {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const body = JSON.stringify({ appID: String(cfg.offer_id), loginCode: String(code) });
        const signStr = "POST\n/cmd/QQCodeLogin\njson\nysdk\n" + timestamp + "\n" + body;
        const digest = hmacSha256Base64(CHANNEL_COMMON.myapp.qqCodeKey, signStr);
        const resp = await fetchDirect("https://ysdk.qq.com/cmd/QQCodeLogin?", "POST", {
            "Content-Type": "json",
            "Auth-Secret-ID": "ysdk",
            "Auth-Secret-Digest": digest,
            "Auth-Request-Time": timestamp,
        }, body);
        const json = JSON.parse(resp.body || "{}");
        if (Number(json.code) !== 0) {
            throw new Error("QQ 授权码交换失败 (code=" + json.code + ")");
        }
        const data = isPlainObject(json.data) ? json.data : null;
        if (!data || Number(data.ret) !== 0 || !data.openID || !data.accessToken) {
            throw new Error("QQ 登录校验失败 (ret=" + (data ? data.ret : -1) + ")");
        }
        return {
            openid: String(data.openID),
            atk: String(data.accessToken),
            rtk: String(data.refreshToken || ""),
            atkExpire: Number(data.expiresIn || 5184000) || 5184000,
            pf: String(pf || ""),
            pfKey: String(pfkey || ""),
        };
    }

    async function verifyMyAppQqImplicit(cfg, imp) {
        const ts = String(Date.now());
        const sig = ysdkSig(ts);
        const resp = await fetchDirect(
            "https://ysdk.qq.com/auth/qq_verify_login?" + encodeForm({
                channel: "00000000",
                offerid: cfg.offer_id,
                atk: imp.accessToken,
                ptk: imp.payToken || "",
                openid: imp.openid,
                loginType: "0",
                loginplatform: "0",
                platform: "desktop_m_qq",
                isCheckATK: "1",
                isCheckPTK: "1",
                version: cfg.sdk_version,
                sig,
                timestamp: ts,
                appid: cfg.offer_id,
                client_hope_switch: "1",
                anti_hope_switch: "1",
                visitor_switch: "-1",
                regChannel: "",
            }),
            "GET", {}
        );
        const json = JSON.parse(resp.body || "{}");
        if (Number(resp.statusCode) !== 200 || Number(json.ret) !== 0) {
            throw new Error("QQ YSDK 校验失败 (ret=" + json.ret + ")");
        }
        return {
            openid: String(json.openid || imp.openid),
            atk: String(json.atk || imp.accessToken),
            rtk: String(json.rtk || ""),
            atkExpire: Number(json.atk_expire || imp.expiresIn || 7200) || 7200,
            pf: String(json.pf || ""),
            pfKey: String(json.pfKey || ""),
        };
    }

    async function startMyAppQqQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "myapp_qq");
        if (!cfg) return { ok: false, error: "当前游戏未配置应用宝 QQ 渠道" };
        const gs = getGameState(state, gid);
        const ua = CHANNEL_COMMON.myapp.qqUa;
        const mAuthUrl =
            "https://openmobile.qq.com/oauth2.0/m_authorize?client_id=" + quoteStrict(cfg.offer_id) +
            "&scope=all&redirect_uri=auth://tauth.qq.com/&style=qr&response_type=code";

        const r1 = await fetchDirect(mAuthUrl, "GET", { "User-Agent": ua });
        let cookies = qqMergeCookies({}, r1.headers);
        let xloginUrl = "";
        const loc1 = getHeader(r1.headers, "Location");
        if (loc1 && loc1.indexOf("xlogin") !== -1) {
            xloginUrl = resolveRelativeUrl(mAuthUrl, loc1);
        } else {
            const mSrc = /var\s+src\s*=\s*["']([^"']+)["']/.exec(String(r1.body || ""));
            if (mSrc && mSrc[1]) xloginUrl = decodeJsEscapes(mSrc[1]);
        }
        if (!xloginUrl || xloginUrl.indexOf("?") === -1) {
            return { ok: false, error: "QQ 授权页初始化失败" };
        }
        const xloginQs = xloginUrl.slice(xloginUrl.indexOf("?") + 1);

        const r2 = await fetchDirect(xloginUrl, "GET", {
            "User-Agent": ua,
            Referer: mAuthUrl,
            Cookie: serializeCookies(cookies),
        });
        cookies = qqMergeCookies(cookies, r2.headers);
        const verMatch = /ptui_version\s*=\s*encodeURIComponent\(["']([^"']+)["']\)/.exec(String(r2.body || ""));
        const jsVer = verMatch ? verMatch[1] : "";

        const qrShowUrl =
            "https://ssl.ptlogin2.qq.com/ptqrshow?s=8&e=0&appid=716027609&type=1&t=" + Math.random() +
            "&u1=http%3A%2F%2Fconnect.qq.com&daid=381&pt_3rd_aid=" + quoteStrict(cfg.offer_id);
        const r3 = await fetchDirect(qrShowUrl, "GET", {
            "User-Agent": ua,
            Referer: xloginUrl,
            Cookie: serializeCookies(cookies),
        });
        cookies = qqMergeCookies(cookies, r3.headers);

        const cbMatch = /ptui_qrcode_CB\s*\(\s*(\{[\s\S]*?\})\s*\)/.exec(String(r3.body || ""));
        let qrJson = {};
        try { qrJson = cbMatch ? JSON.parse(cbMatch[1]) : {}; } catch (_) {}
        const qrUrl = String(qrJson.qrcode || "");
        if (!qrUrl || !cookies.qrsig) {
            return { ok: false, error: "获取 QQ 二维码失败" };
        }

        gs.pendingQr.myapp_qq = {
            qrsig: cookies.qrsig,
            cookies,
            xloginUrl,
            xloginQs,
            mAuthUrl,
            jsVer,
            createdAt: Date.now(),
        };
        saveState(state);
        return {
            ok: true,
            kind: "text",
            qrText: qrUrl,
            webUrl: "wtloginmqq3://ptlogin/qlogin?qrcode=" + quoteStrict(qrUrl),
            webLabel: "QQ 一键授权",
            tip: "请使用 QQ 扫码或点下方「QQ 一键授权」，确认后切回本页即可",
        };
    }

    async function pollMyAppQqQr(state, gameId) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "myapp_qq");
        const gs = getGameState(state, gid);
        const p = gs.pendingQr.myapp_qq;
        if (p && p.done && Date.now() - Number(p.completedAt || 0) < 60000) {
            return { status: "ok", nick: String(p.nick || "") };
        }
        if (!cfg || !p || !p.qrsig || !p.xloginQs) return { status: "expired", msg: "请先生成二维码" };

        const ua = CHANNEL_COMMON.myapp.qqUa;
        const openLoginData = p.xloginQs + "&pt_flex=1";
        const pollUrl =
            "https://ssl.ptlogin2.qq.com/ptqrlogin?u1=http%3A%2F%2Fconnect.qq.com" +
            "&from_ui=1&type=1&ptlang=2052" +
            "&ptqrtoken=" + qqHash33(p.qrsig) +
            "&daid=381&aid=716027609" +
            "&pt_3rd_aid=" + quoteStrict(cfg.offer_id) +
            "&pt_openlogin_data=" + quoteStrict(openLoginData) +
            "&device=2&ptopt=1&pt_uistyle=35" +
            (p.jsVer ? "&jsver=" + quoteStrict(p.jsVer) : "") +
            "&r=" + Math.random();

        const resp = await fetchDirect(pollUrl, "GET", {
            "User-Agent": ua,
            Referer: p.xloginUrl || "https://xui.ptlogin2.qq.com/",
            Cookie: serializeCookies(p.cookies),
        });
        const cookies = qqMergeCookies(p.cookies, resp.headers);
        const cb = parsePtuiCb(resp.body);
        if (!cb || cb.length === 0) return { status: "pending" };

        const code = String(cb[0] || "");
        if (code === "66") return { status: "pending", code };
        if (code === "67") return { status: "scanned", code };
        if (code === "65" || code === "68") {
            delete gs.pendingQr.myapp_qq;
            saveState(state);
            return { status: "expired", msg: cb[4] || "二维码已失效，请重新获取" };
        }
        if (code !== "0") {
            return { status: "error", msg: cb[4] || ("QQ 扫码失败 code=" + code) };
        }

        const sigUrl = String(cb[2] || "");
        const cbNick = String(cb[5] || "").trim();
        const oauthRes = await resolveQqOAuthFromRedirect(sigUrl, cookies, cfg, p);
        if (!oauthRes) {
            return { status: "error", msg: "QQ 授权回调解析失败，请重试" };
        }

        const tokenInfo = oauthRes.flow === "code"
            ? await exchangeMyAppQqCode(cfg, oauthRes.code, oauthRes.pf, oauthRes.pfkey)
            : await verifyMyAppQqImplicit(cfg, oauthRes);

        let nick = cbNick || tokenInfo.openid.slice(0, 10);
        try {
            const uResp = await fetchDirect(
                "https://graph.qq.com/user/get_user_info?access_token=" + quoteStrict(tokenInfo.atk) +
                "&oauth_consumer_key=" + quoteStrict(cfg.offer_id) +
                "&openid=" + quoteStrict(tokenInfo.openid),
                "GET", {}
            );
            const uJson = JSON.parse(uResp.body || "{}");
            if (uJson.nickname) nick = String(uJson.nickname);
        } catch (_) {}

        saveChannelCred(gs, "myapp_qq", {
            openid: tokenInfo.openid,
            atk: tokenInfo.atk,
            rtk: tokenInfo.rtk,
            atkExpire: tokenInfo.atkExpire,
            issuedAt: Math.floor(Date.now() / 1000),
            pf: tokenInfo.pf,
            pfKey: tokenInfo.pfKey,
            nick,
            updatedAt: Date.now(),
        });
        gs.pendingQr.myapp_qq = { done: true, nick, completedAt: Date.now() };
        gs.activeMode = "myapp_qq";
        saveState(state);
        notify((game ? game.name : gid) + " 应用宝(QQ) 登录成功", nick, "已切换当前模式为应用宝(QQ)");
        return { status: "ok", nick };
    }

    async function prepareMyAppQqSession(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "myapp_qq");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "myapp_qq");
        if (!cfg || !c || !c.openid || !c.atk) return null;

        const extraDataStr = JSON.stringify({
            login_type: 2,
            session_id: "openid",
            session_type: "kp_actoken",
            openid: c.openid,
            openkey: c.atk,
            pf: c.pf || "",
            pfkey: c.pfKey || "",
            zoneid: "1",
        });

        return {
            channel: "myapp",
            loginChannel: "myapp",
            appChannel: "myapp",
            sdkVersion: cfg.sdk_version,
            uid: c.openid,
            session: c.atk,
            escapeSlash: true,
            extraReq: {
                is_unisdk_guest: 0,
                get_access_token: "1",
                extra_data: extraDataStr,
                realname: JSON.stringify({ realname_type: 0, age: 22 }),
            },
            extraSeed: {
                extra_data: extraDataStr,
                realname: JSON.stringify({ realname_type: 0, age: 22 }),
            },
            diag: "qq_ok",
        };
    }

    // ── Channel 7: UC / 九游 (AES-128-CBC + RSA-PKCS1v15 + SMS) ──

    const AES_SBOX = new Uint8Array([
        0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
        0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
        0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
        0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
        0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
        0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
        0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
        0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
        0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
        0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
        0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
        0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
        0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
        0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
        0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
        0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
    ]);
    const AES_INV_SBOX = new Uint8Array(256);
    for (let i = 0; i < 256; i++) AES_INV_SBOX[AES_SBOX[i]] = i;
    const AES_RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

    function aesGmul(a, b) {
        let p = 0;
        for (let i = 0; i < 8; i++) {
            if (b & 1) p ^= a;
            const hi = a & 0x80;
            a = (a << 1) & 0xff;
            if (hi) a ^= 0x1b;
            b >>>= 1;
        }
        return p;
    }

    function aes128ExpandKey(key) {
        const rk = new Uint8Array(176);
        rk.set(key.subarray(0, 16), 0);
        for (let i = 4; i < 44; i++) {
            let t0 = rk[(i - 1) * 4], t1 = rk[(i - 1) * 4 + 1], t2 = rk[(i - 1) * 4 + 2], t3 = rk[(i - 1) * 4 + 3];
            if (i % 4 === 0) {
                const tmp = t0;
                t0 = AES_SBOX[t1] ^ AES_RCON[i / 4];
                t1 = AES_SBOX[t2];
                t2 = AES_SBOX[t3];
                t3 = AES_SBOX[tmp];
            }
            rk[i * 4] = rk[(i - 4) * 4] ^ t0;
            rk[i * 4 + 1] = rk[(i - 4) * 4 + 1] ^ t1;
            rk[i * 4 + 2] = rk[(i - 4) * 4 + 2] ^ t2;
            rk[i * 4 + 3] = rk[(i - 4) * 4 + 3] ^ t3;
        }
        return rk;
    }

    function aes128EncryptBlock(inp, rk) {
        const s = new Uint8Array(16);
        for (let i = 0; i < 16; i++) s[i] = inp[i] ^ rk[i];
        for (let r = 1; r <= 10; r++) {
            for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
            // ShiftRows (column-major)
            let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
            t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
            t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
            if (r < 10) {
                for (let c = 0; c < 4; c++) {
                    const o = c * 4;
                    const a0 = s[o], a1 = s[o + 1], a2 = s[o + 2], a3 = s[o + 3];
                    s[o] = aesGmul(a0, 2) ^ aesGmul(a1, 3) ^ a2 ^ a3;
                    s[o + 1] = a0 ^ aesGmul(a1, 2) ^ aesGmul(a2, 3) ^ a3;
                    s[o + 2] = a0 ^ a1 ^ aesGmul(a2, 2) ^ aesGmul(a3, 3);
                    s[o + 3] = aesGmul(a0, 3) ^ a1 ^ a2 ^ aesGmul(a3, 2);
                }
            }
            const ro = r * 16;
            for (let i = 0; i < 16; i++) s[i] ^= rk[ro + i];
        }
        return s;
    }

    function aes128DecryptBlock(inp, rk) {
        const s = new Uint8Array(16);
        for (let i = 0; i < 16; i++) s[i] = inp[i] ^ rk[160 + i];
        for (let r = 9; r >= 0; r--) {
            // InvShiftRows
            let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
            t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
            t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
            for (let i = 0; i < 16; i++) s[i] = AES_INV_SBOX[s[i]];
            const ro = r * 16;
            for (let i = 0; i < 16; i++) s[i] ^= rk[ro + i];
            if (r > 0) {
                for (let c = 0; c < 4; c++) {
                    const o = c * 4;
                    const a0 = s[o], a1 = s[o + 1], a2 = s[o + 2], a3 = s[o + 3];
                    s[o] = aesGmul(a0, 14) ^ aesGmul(a1, 11) ^ aesGmul(a2, 13) ^ aesGmul(a3, 9);
                    s[o + 1] = aesGmul(a0, 9) ^ aesGmul(a1, 14) ^ aesGmul(a2, 11) ^ aesGmul(a3, 13);
                    s[o + 2] = aesGmul(a0, 13) ^ aesGmul(a1, 9) ^ aesGmul(a2, 14) ^ aesGmul(a3, 11);
                    s[o + 3] = aesGmul(a0, 11) ^ aesGmul(a1, 13) ^ aesGmul(a2, 9) ^ aesGmul(a3, 14);
                }
            }
        }
        return s;
    }

    function aes128CbcEncrypt(plainBytes, key, iv) {
        const rk = aes128ExpandKey(key);
        const padLen = 16 - (plainBytes.length % 16);
        const padded = new Uint8Array(plainBytes.length + padLen);
        padded.set(plainBytes, 0);
        padded.fill(padLen, plainBytes.length);
        const out = new Uint8Array(padded.length);
        let prev = iv;
        const blk = new Uint8Array(16);
        for (let off = 0; off < padded.length; off += 16) {
            for (let i = 0; i < 16; i++) blk[i] = padded[off + i] ^ prev[i];
            const enc = aes128EncryptBlock(blk, rk);
            out.set(enc, off);
            prev = enc;
        }
        return out;
    }

    function aes128CbcDecrypt(cipherBytes, key, iv) {
        if (cipherBytes.length === 0 || cipherBytes.length % 16 !== 0) throw new Error("aes_bad_len");
        const rk = aes128ExpandKey(key);
        const out = new Uint8Array(cipherBytes.length);
        let prev = iv;
        for (let off = 0; off < cipherBytes.length; off += 16) {
            const cur = cipherBytes.subarray(off, off + 16);
            const dec = aes128DecryptBlock(cur, rk);
            for (let i = 0; i < 16; i++) out[off + i] = dec[i] ^ prev[i];
            prev = cur;
        }
        const padLen = out[out.length - 1];
        if (padLen < 1 || padLen > 16 || padLen > out.length) throw new Error("aes_bad_pad");
        for (let i = out.length - padLen; i < out.length; i++) {
            if (out[i] !== padLen) throw new Error("aes_bad_pad");
        }
        return out.subarray(0, out.length - padLen);
    }

    function aes128EcbEncrypt(plainBytes, key) {
        const rk = aes128ExpandKey(key);
        const padLen = 16 - (plainBytes.length % 16);
        const padded = new Uint8Array(plainBytes.length + padLen);
        padded.set(plainBytes, 0);
        padded.fill(padLen, plainBytes.length);
        const out = new Uint8Array(padded.length);
        for (let off = 0; off < padded.length; off += 16) {
            out.set(aes128EncryptBlock(padded.subarray(off, off + 16), rk), off);
        }
        return out;
    }

    function aes128EcbDecrypt(cipherBytes, key) {
        if (cipherBytes.length === 0 || cipherBytes.length % 16 !== 0) throw new Error("aes_bad_len");
        const rk = aes128ExpandKey(key);
        const out = new Uint8Array(cipherBytes.length);
        for (let off = 0; off < cipherBytes.length; off += 16) {
            out.set(aes128DecryptBlock(cipherBytes.subarray(off, off + 16), rk), off);
        }
        const padLen = out[out.length - 1];
        if (padLen < 1 || padLen > 16 || padLen > out.length) throw new Error("aes_bad_pad");
        for (let i = out.length - padLen; i < out.length; i++) {
            if (out[i] !== padLen) throw new Error("aes_bad_pad");
        }
        return out.subarray(0, out.length - padLen);
    }

    function bytesToBigInt(bytes) {
        let hex = "";
        for (let i = 0; i < bytes.length; i++) hex += hex2(bytes[i]);
        return BigInt("0x" + (hex || "0"));
    }

    function bigIntToBytes(n, len) {
        let hex = n.toString(16);
        if (hex.length % 2) hex = "0" + hex;
        const out = new Uint8Array(len);
        const rawLen = hex.length / 2;
        const start = len - rawLen;
        for (let i = 0; i < rawLen; i++) {
            const idx = start + i;
            if (idx >= 0) out[idx] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    function bigModPow(base, exp, mod) {
        let result = 1n;
        let b = base % mod;
        let e = exp;
        while (e > 0n) {
            if (e & 1n) result = (result * b) % mod;
            e >>= 1n;
            b = (b * b) % mod;
        }
        return result;
    }

    function parseDerRsaSpki(b64) {
        const der = base64DecodeBytes(b64);
        let pos = 0;
        const readTagLen = () => {
            const tag = der[pos++];
            let len = der[pos++];
            if (len & 0x80) {
                const cnt = len & 0x7f;
                len = 0;
                for (let i = 0; i < cnt; i++) len = (len << 8) | der[pos++];
            }
            return { tag, len };
        };
        if (readTagLen().tag !== 0x30) throw new Error("der_no_seq");
        const alg = readTagLen();
        if (alg.tag !== 0x30) throw new Error("der_no_alg");
        pos += alg.len;
        const bs = readTagLen();
        if (bs.tag !== 0x03) throw new Error("der_no_bitstr");
        pos += 1; // unused bits byte (0x00)
        if (readTagLen().tag !== 0x30) throw new Error("der_no_rsaseq");
        const nHdr = readTagLen();
        if (nHdr.tag !== 0x02) throw new Error("der_no_n");
        let nBytes = der.subarray(pos, pos + nHdr.len);
        pos += nHdr.len;
        while (nBytes.length > 1 && nBytes[0] === 0) nBytes = nBytes.subarray(1);
        const eHdr = readTagLen();
        if (eHdr.tag !== 0x02) throw new Error("der_no_e");
        const eBytes = der.subarray(pos, pos + eHdr.len);
        return { n: bytesToBigInt(nBytes), e: bytesToBigInt(eBytes), kLen: nBytes.length };
    }

    function rsaPkcs1v15Encrypt(plainBytes, pub) {
        const psLen = pub.kLen - plainBytes.length - 3;
        if (psLen < 8) throw new Error("rsa_msg_too_long");
        const em = new Uint8Array(pub.kLen);
        em[0] = 0x00;
        em[1] = 0x02;
        for (let i = 0; i < psLen; i++) em[2 + i] = 1 + Math.floor(Math.random() * 255);
        em[2 + psLen] = 0x00;
        em.set(plainBytes, 3 + psLen);
        const c = bigModPow(bytesToBigInt(em), pub.e, pub.n);
        return bigIntToBytes(c, pub.kLen);
    }


    function sha1Bytes(messageBytes) {
        const bytes = messageBytes instanceof Uint8Array ? messageBytes : new Uint8Array(messageBytes);
        const bitLen = bytes.length * 8;
        const padLen = ((56 - ((bytes.length + 1) % 64)) + 64) % 64;
        const total = bytes.length + 1 + padLen + 8;
        const buf = new Uint8Array(total);
        buf.set(bytes, 0);
        buf[bytes.length] = 0x80;
        const hi = Math.floor(bitLen / 0x100000000);
        const lo = bitLen >>> 0;
        buf[total - 8] = (hi >>> 24) & 0xff; buf[total - 7] = (hi >>> 16) & 0xff;
        buf[total - 6] = (hi >>> 8) & 0xff;  buf[total - 5] = hi & 0xff;
        buf[total - 4] = (lo >>> 24) & 0xff; buf[total - 3] = (lo >>> 16) & 0xff;
        buf[total - 2] = (lo >>> 8) & 0xff;  buf[total - 1] = lo & 0xff;
        let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
        const w = new Int32Array(80);
        const rol = (v, n) => (v << n) | (v >>> (32 - n));
        for (let off = 0; off < total; off += 64) {
            for (let i = 0; i < 16; i++) {
                const p = off + i * 4;
                w[i] = (buf[p] << 24) | (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3];
            }
            for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
            let a = h0, b = h1, c = h2, d = h3, e = h4;
            for (let i = 0; i < 80; i++) {
                let f, k;
                if (i < 20) { f = (b & c) | ((~b) & d); k = 0x5a827999; }
                else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
                else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
                else { f = b ^ c ^ d; k = 0xca62c1d6; }
                const t = (rol(a, 5) + f + e + k + w[i]) | 0;
                e = d; d = c; c = rol(b, 30); b = a; a = t;
            }
            h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
        }
        const out = new Uint8Array(20);
        const hs = [h0, h1, h2, h3, h4];
        for (let i = 0; i < 5; i++) {
            out[i * 4] = (hs[i] >>> 24) & 0xff; out[i * 4 + 1] = (hs[i] >>> 16) & 0xff;
            out[i * 4 + 2] = (hs[i] >>> 8) & 0xff; out[i * 4 + 3] = hs[i] & 0xff;
        }
        return out;
    }

    function hmacSha1Base64(keyStr, msgStr) {
        let k = new Uint8Array(utf8ToBytes(keyStr));
        const m = new Uint8Array(utf8ToBytes(msgStr));
        if (k.length > 64) k = sha1Bytes(k);
        const kp = new Uint8Array(64);
        kp.set(k, 0);
        const ipad = new Uint8Array(64 + m.length);
        const opad = new Uint8Array(64 + 20);
        for (let i = 0; i < 64; i++) { ipad[i] = kp[i] ^ 0x36; opad[i] = kp[i] ^ 0x5c; }
        ipad.set(m, 64);
        opad.set(sha1Bytes(ipad), 64);
        return base64EncodeBytes(sha1Bytes(opad));
    }

    function aes128CtrCrypt(inputBytes, keyBytes, ivBytes) {
        const rk = aes128ExpandKey(keyBytes);
        const ctr = new Uint8Array(16);
        ctr.set(ivBytes.subarray(0, 16), 0);
        const out = new Uint8Array(inputBytes.length);
        for (let off = 0; off < inputBytes.length; off += 16) {
            const ks = aes128EncryptBlock(ctr, rk);
            const end = Math.min(16, inputBytes.length - off);
            for (let i = 0; i < end; i++) out[off + i] = inputBytes[off + i] ^ ks[i];
            for (let i = 15; i >= 0; i--) {
                ctr[i] = (ctr[i] + 1) & 0xff;
                if (ctr[i] !== 0) break;
            }
        }
        return out;
    }

    function mgf1Sha1(seed, len) {
        const out = new Uint8Array(len);
        let off = 0, ctr = 0;
        while (off < len) {
            const inp = new Uint8Array(seed.length + 4);
            inp.set(seed, 0);
            inp[seed.length] = (ctr >>> 24) & 0xff;
            inp[seed.length + 1] = (ctr >>> 16) & 0xff;
            inp[seed.length + 2] = (ctr >>> 8) & 0xff;
            inp[seed.length + 3] = ctr & 0xff;
            const h = sha1Bytes(inp);
            const take = Math.min(20, len - off);
            out.set(h.subarray(0, take), off);
            off += take;
            ctr++;
        }
        return out;
    }

    function rsaOaepSha1Encrypt(plainBytes, pub) {
        const hLen = 20;
        const k = pub.kLen;
        const dbLen = k - hLen - 1;
        if (plainBytes.length > dbLen - hLen - 1) throw new Error("rsa_oaep_msg_too_long");
        const db = new Uint8Array(dbLen);
        db.set(sha1Bytes(new Uint8Array(0)), 0);
        db[dbLen - plainBytes.length - 1] = 0x01;
        db.set(plainBytes, dbLen - plainBytes.length);
        const seed = randomBytes(hLen);
        const dbMask = mgf1Sha1(seed, dbLen);
        for (let i = 0; i < dbLen; i++) db[i] ^= dbMask[i];
        const seedMask = mgf1Sha1(db, hLen);
        for (let i = 0; i < hLen; i++) seed[i] ^= seedMask[i];
        const em = new Uint8Array(k);
        em[0] = 0x00;
        em.set(seed, 1);
        em.set(db, 1 + hLen);
        const c = bigModPow(bytesToBigInt(em), pub.e, pub.n);
        return bigIntToBytes(c, k);
    }

    function bytesToHexLower(bytes) {
        let s = "";
        for (let i = 0; i < bytes.length; i++) s += hex2(bytes[i]);
        return s;
    }

    function hexToBytes(hexStr) {
        const s = String(hexStr || "").trim();
        const out = new Uint8Array(Math.floor(s.length / 2));
        for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
        return out;
    }

    function randomBytes(n) {
        const out = new Uint8Array(n);
        for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
        return out;
    }

    function ensureUcDevice(state, gameId) {
        const gs = getGameState(state, gameId);
        let d = isPlainObject(gs.devices.uc) ? gs.devices.uc : null;
        if (!d || !d.androidId || !d.utdid || !d.csid) {
            d = {
                androidId: (d && d.androidId) || randomHex(16),
                utdid: (d && d.utdid) || randomHex(24),
                csid: (d && d.csid) || randomUuid(),
                firstInstallTime: (d && d.firstInstallTime) || Date.now(),
                rsaVer: (d && d.rsaVer) || CHANNEL_COMMON.uc.initRsaVer,
                rsaPubKeyB64: (d && d.rsaPubKeyB64) || CHANNEL_COMMON.uc.initRsaPubKeyB64,
                werewolf: (d && d.werewolf) || "",
                si: (d && d.si) || "",
            };
            gs.devices.uc = d;
            saveState(state);
        }
        return d;
    }

    function ucBuildClientData(dev) {
        const md5Upper = (s) => md5Hex(s || "ffffffffffffffff").toUpperCase();
        const mikasa = md5Upper("");
        const sola = md5Upper("");
        const ackerman = md5Upper(dev.androidId);
        const kaisa = md5Upper(dev.csid);
        const uya = md5Upper(dev.utdid);
        const ex = [
            "werewolf:" + (dev.werewolf || ""),
            "orient:L",
            "sola:" + sola,
            "csid:" + dev.csid,
            "netType:-2",
            "bssid:02:00:00:00:00:00",
            "utdid:" + dev.utdid,
            "net_id:-1",
            "imsi:",
            "osId:" + dev.androidId,
            "resY:1080",
            "resX:1920",
            "ssid:<unknown ssid>",
            "mac:",
            "kaisa:" + kaisa,
            "ackerman:" + ackerman,
            "imei:",
            "mikasa:" + mikasa,
            "model:Pixel 6",
            "mobi:",
            "net:wifi",
            "uya:" + uya,
            "oaId:null",
        ].join("|");
        return {
            ex,
            fr: "API Level-33 - Google Pixel 6-13",
            os: "android",
            si: dev.si || "",
            ve: CHANNEL_COMMON.uc.clientSdkVer,
            mve: CHANNEL_COMMON.uc.clientSdkVer,
            appId: CHANNEL_COMMON.uc.appId,
            apiLevel: 33,
            ssid: "<unknown ssid>",
        };
    }

    function ucBuildGameData(cfg, dev) {
        return {
            cpId: 0,
            gameId: cfg.uc_game_id,
            channelId: "",
            serverId: 0,
            serverName: "",
            roleId: "",
            roleName: "",
            roleLevel: "",
            zoneId: "",
            zoneName: "",
            apkChannelId: "",
            versionCode: cfg.version_code,
            versionName: cfg.version_name,
            brandId: "JY",
            firstInstallTime: Number(dev.firstInstallTime) || Date.now(),
            packType: "net",
            sign: "",
            runtimeType: "",
        };
    }

    async function ucCallApi(cfg, dev, service, data) {
        const ucCommon = CHANNEL_COMMON.uc;
        const pub = parseDerRsaSpki(dev.rsaPubKeyB64 || ucCommon.initRsaPubKeyB64);
        const aesKey = randomBytes(16);
        const aesIv = randomBytes(16);
        const body = {
            id: Date.now(),
            service,
            data: data || {},
            game: ucBuildGameData(cfg, dev),
            client: ucBuildClientData(dev),
        };
        const plainBytes = new Uint8Array(utf8ToBytes(JSON.stringify(body)));
        const encPayload = {
            k: base64EncodeBytes(rsaPkcs1v15Encrypt(aesKey, pub)),
            i: base64EncodeBytes(rsaPkcs1v15Encrypt(aesIv, pub)),
            d: base64EncodeBytes(aes128CbcEncrypt(plainBytes, aesKey, aesIv)),
            v: Number(dev.rsaVer) || ucCommon.initRsaVer,
        };
        const host = ucCommon.hostMap[service] || (String(service || "").indexOf("unifiedAccount.") === 0 ? "sdk-account.9game.cn" : ucCommon.defaultHost);
        // UC SDK API MUST use HTTP (HTTPS resets connection)
        const url = "http://" + host + "/ng/client/" + service + "?ver=0&df=adat&os=android";
        const resp = await fetchDirect(url, "POST", {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "okhttp/${project.version}",
            Host: host,
        }, JSON.stringify(encPayload));
        const rawJson = JSON.parse(resp.body || "{}");
        const code = rawJson.c !== undefined ? rawJson.c : -1;
        if (!rawJson.d) return { code, state: {} };
        const decBytes = aes128CbcDecrypt(base64DecodeBytes(rawJson.d), aesKey, aesIv);
        const result = JSON.parse(bytesToUtf8(decBytes));
        result.code = code;
        return result;
    }

    async function ucInitConfig(state, gameId, force) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "uc_platform");
        if (!cfg) throw new Error("当前游戏未配置九游渠道");
        const gs = getGameState(state, gid);
        const dev = ensureUcDevice(state, gid);
        if (!force && dev.si) return dev;
        try {
            const skRes = await ucCallApi(cfg, dev, "system.getSecurityKey", {});
            if (skRes && skRes.state && Number(skRes.state.code) === 1 && isPlainObject(skRes.data)) {
                const secKey = String(skRes.data.securityKey || "");
                const bar = secKey.indexOf("|");
                if (bar > 0) {
                    const ver = parseInt(secKey.slice(0, bar), 10);
                    const b64 = secKey.slice(bar + 1);
                    if (Number.isInteger(ver) && b64) {
                        parseDerRsaSpki(b64); // validate before persisting
                        dev.rsaVer = ver;
                        dev.rsaPubKeyB64 = b64;
                    }
                }
                const wf = String(skRes.data.device || skRes.data.crcCode || "");
                if (wf) dev.werewolf = wf;
            }
        } catch (_) {}
        const siRes = await ucCallApi(cfg, dev, "si.apply", {});
        if (siRes && siRes.state && Number(siRes.state.code) === 1 && isPlainObject(siRes.data) && siRes.data.si) {
            dev.si = String(siRes.data.si);
        }
        gs.devices.uc = dev;
        saveState(state);
        return dev;
    }

    function ucAppendRedirectUri(rawUrl, cbUrl) {
        const u = String(rawUrl || "").trim();
        if (!u || !cbUrl) return u;
        const enc = encodeURIComponent(cbUrl);
        if (/([?&])redirect_uri=[^&#]*/i.test(u)) {
            return u.replace(/([?&])redirect_uri=[^&#]*/i, "$1redirect_uri=" + enc);
        }
        const hashIdx = u.indexOf("#");
        const base = hashIdx >= 0 ? u.slice(0, hashIdx) : u;
        const hash = hashIdx >= 0 ? u.slice(hashIdx) : "";
        const sep = base.indexOf("?") >= 0 ? "&" : "?";
        return base + sep + "redirect_uri=" + enc + hash;
    }

    function ucBuildRecheckReply(state, gid, action, sc, res, stMsg) {
        const d = isPlainObject(res && res.data) ? res.data : {};
        const rawUrl = String(d.authUrl || d.auth_url || "").trim();
        if (!rawUrl) {
            return { ok: false, error: "触发九游安全风控(code=" + sc + ")，未返回验证地址，请稍后重试" };
        }
        const rid = randomHex(12);
        const finalUrl = ucAppendRedirectUri(rawUrl, "http://mikasa.ackerman/login/onRecheckSuccess");
        state.pendingUcRecheck = { rid, authCode: "", createdAt: Date.now() };
        saveState(state);
        log("uc recheck", "game=" + gid + " action=" + action + " code=" + sc);
        return {
            ok: false,
            needRecheck: true,
            rid,
            recheckCode: sc,
            authUrl: finalUrl,
            msg: String(stMsg || "触发九游二次安全验证"),
        };
    }

    function renderUcRecheckCallbackHtml(rid, authCode) {
        const msg = JSON.stringify({ type: "uc_recheck_ok", rid: String(rid || ""), authCode: String(authCode || "") });
        return "<!doctype html><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<title>九游安全验证</title><body style='font-family:-apple-system,sans-serif;text-align:center;padding:40px 20px'>"
            + "<h3>" + (authCode ? "验证已通过，正在返回控制面板..." : "未收到验证凭证") + "</h3>"
            + "<p><a href='" + PANEL_BASE + "'>返回控制面板</a></p><script>"
            + "var m=" + msg + ";if(m.authCode){try{if(parent&&parent!==window)parent.postMessage(m,'*');}catch(_){}"
            + "try{if(opener)opener.postMessage(m,'*');}catch(_){}setTimeout(function(){try{window.close();}catch(_){}},500);}</script></body>";
    }

    async function ucSendSms(state, gameId, mobile, countryCode, authCode) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "uc_platform");
        if (!cfg) return { ok: false, error: "当前游戏未配置九游渠道" };
        const m = String(mobile || "").trim();
        const cc = String(countryCode || "86").trim() || "86";
        const ac = String(authCode || "").trim();
        if (!m) return { ok: false, error: "请输入手机号" };
        const dev = await ucInitConfig(state, gid, false);
        const reqData = { mobile: m, countryCode: cc };
        if (ac) reqData.authCode = ac;
        const res = await ucCallApi(cfg, dev, "unifiedAccount.sendSmsCode", reqData);
        const st = (res && res.state) || {};
        const sc1 = Number(st.code);
        if (sc1 === 1) return { ok: true };
        if (sc1 === 112 || sc1 === 113 || sc1 === 213) {
            return ucBuildRecheckReply(state, gid, "send_sms", sc1, res, st.msg);
        }
        // If SI or key expired, re-init once and retry
        if (sc1 !== 1 && dev.si && !ac) {
            dev.rsaVer = CHANNEL_COMMON.uc.initRsaVer;
            dev.rsaPubKeyB64 = CHANNEL_COMMON.uc.initRsaPubKeyB64;
            dev.si = "";
            await ucInitConfig(state, gid, true);
            const retry = await ucCallApi(cfg, dev, "unifiedAccount.sendSmsCode", reqData);
            const st2 = (retry && retry.state) || {};
            const sc2 = Number(st2.code);
            if (sc2 === 1) return { ok: true };
            if (sc2 === 112 || sc2 === 113 || sc2 === 213) {
                return ucBuildRecheckReply(state, gid, "send_sms", sc2, retry, st2.msg);
            }
            return { ok: false, error: String(st2.msg || ("发送失败 code=" + st2.code)) };
        }
        return { ok: false, error: String(st.msg || ("发送失败 code=" + st.code)) };
    }


    function ucFormatAidLabel(a, idx) {
        if (!isPlainObject(a)) return "小号 " + ((idx || 0) + 1);
        const rem = String(a.accountRemark || "").trim();
        const desc = String(a.description || "").trim();
        const sub = String(a.subDescription || "").trim();
        const alias = String(a.accountAlias || "").trim();
        let rolePart = "";
        if (typeof a.accountRoleInfo === "string" && a.accountRoleInfo.trim().charAt(0) === "{") {
            try {
                const ri = JSON.parse(a.accountRoleInfo);
                const rParts = [ri.zoneName, ri.roleName, ri.roleLevel ? ("Lv." + ri.roleLevel) : ""].filter(Boolean);
                if (rParts.length) rolePart = rParts.join(" ");
            } catch (_) {}
        }
        const parts = [];
        for (const p of [rem, desc, sub, rolePart, alias]) {
            if (p && parts.indexOf(p) === -1) parts.push(p);
        }
        if (parts.length === 0) return String(a.accountId || ("小号 " + ((idx || 0) + 1)));
        return parts.slice(0, 2).join(" · ");
    }

    function ucNormalizeAidList(rawList) {
        const out = [];
        const seen = {};
        const list = Array.isArray(rawList) ? rawList : [];
        for (let i = 0; i < list.length; i++) {
            const a = list[i];
            const id = String((a && a.accountId) || "").trim();
            if (!id || seen[id]) continue;
            seen[id] = 1;
            out.push({
                subOpenId: id,
                nickName: ucFormatAidLabel(a, out.length),
            });
        }
        return out;
    }

    async function ucFetchAllSubAccounts(cfg, dev, serviceTicket, initialList, initialTotal) {
        const st = String(serviceTicket || "").trim();
        let allRaw = Array.isArray(initialList) ? initialList.slice() : [];
        let total = Number(initialTotal || 0);
        if (!st) return ucNormalizeAidList(allRaw);

        if (allRaw.length === 0) {
            try {
                const r1 = await ucCallApi(cfg, dev, "unifiedAccount.loginAccountSwitch", { serviceTicket: st });
                if (r1 && Number((r1.state || {}).code) === 1 && isPlainObject(r1.data)) {
                    if (Array.isArray(r1.data.accountList)) allRaw = r1.data.accountList.slice();
                    total = Number(r1.data.totalCount || allRaw.length);
                }
            } catch (_) {}
        }
        if (allRaw.length === 0) {
            try {
                const rp1 = await ucCallApi(cfg, dev, "unifiedAccount.pageQueryGameAccount", {
                    serviceTicket: st,
                    page: 1,
                    size: 10,
                });
                if (rp1 && Number((rp1.state || {}).code) === 1 && isPlainObject(rp1.data)) {
                    if (Array.isArray(rp1.data.accountList)) allRaw = rp1.data.accountList.slice();
                    total = Number(rp1.data.totalCount || allRaw.length);
                }
            } catch (_) {}
        }
        for (let page = 2; page <= 5 && ((total > allRaw.length) || (total === 0 && allRaw.length >= (page - 1) * 10)); page++) {
            try {
                const rp = await ucCallApi(cfg, dev, "unifiedAccount.pageQueryGameAccount", {
                    serviceTicket: st,
                    page,
                    size: 10,
                });
                if (!rp || Number((rp.state || {}).code) !== 1 || !isPlainObject(rp.data)) break;
                const more = Array.isArray(rp.data.accountList) ? rp.data.accountList : [];
                if (rp.data.totalCount) total = Number(rp.data.totalCount);
                if (more.length === 0) break;
                allRaw = allRaw.concat(more);
                if (more.length < 10) break;
            } catch (_) {
                break;
            }
        }
        return ucNormalizeAidList(allRaw);
    }

    async function ucLoginByServiceTicket(cfg, dev, serviceTicket, accountId, refreshToken) {
        const req = {
            clusterCode: "",
            serviceTicket: String(serviceTicket || ""),
            accountId: String(accountId || ""),
            silent: false,
        };
        if (refreshToken) req.refreshToken = String(refreshToken);
        return ucCallApi(cfg, dev, "unifiedAccount.loginByServiceTicket", req);
    }

    async function ucSwitchSubAccount(state, gameId, targetAid) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "uc_platform");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "uc_platform");
        const sub = String(targetAid || "").trim();
        if (!cfg || !c || !sub) return { ok: false, error: "参数无效" };
        if (!c.serviceTicket) return { ok: false, error: "当前账号缺少 serviceTicket，请重新短信登录一次以启用切小号" };
        const dev = await ucInitConfig(state, gid, false);
        const res = await ucLoginByServiceTicket(cfg, dev, c.serviceTicket, sub, c.refreshToken || "");
        const st = (res && res.state) || {};
        const d = isPlainObject(res && res.data) ? res.data : {};
        if (Number(st.code) !== 1 || !d.sid) {
            return { ok: false, error: String(st.msg || ("切小号失败 code=" + st.code)) };
        }
        const now = Math.floor(Date.now() / 1000);
        const aid = String(d.accountId || d.ucid || sub).trim();
        const found = (c.subAccounts || []).find((s) => s.subOpenId === aid || s.subOpenId === sub);
        const baseNick = String(c.mobile || d.mobile || c.passportKey || "").trim();
        const subLabel = found ? found.nickName : (isPlainObject(d.accountInfo) ? ucFormatAidLabel(d.accountInfo, 0) : aid);
        const cred = Object.assign({}, c, {
            sid: String(d.sid),
            accountId: aid,
            refreshToken: String(d.refreshToken || c.refreshToken || ""),
            serviceTicket: String(d.serviceTicket || c.serviceTicket || ""),
            sidExpireTime: now + Number(d.timeout || 86400),
            nick: baseNick && baseNick !== subLabel ? (baseNick + "-" + subLabel) : subLabel,
            updatedAt: Date.now(),
        });
        saveChannelCred(gs, "uc_platform", cred);
        saveState(state);
        return { ok: true, nick: cred.nick };
    }

    async function ucLoginBySms(state, gameId, mobile, smsCode, countryCode, authCode) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "uc_platform");
        if (!cfg) return { ok: false, error: "当前游戏未配置九游渠道" };
        const m = String(mobile || "").trim();
        const code = String(smsCode || "").trim();
        const cc = String(countryCode || "86").trim() || "86";
        const ac = String(authCode || "").trim();
        if (!m || !code) return { ok: false, error: "请输入手机号和验证码" };
        const dev = await ucInitConfig(state, gid, false);
        const gs = getGameState(state, gid);
        const loginReqData = {
            mobile: m,
            countryCode: cc,
            smsCode: code,
            loginType: 1,
        };
        if (ac) loginReqData.authCode = ac;
        let res = await ucCallApi(cfg, dev, "unifiedAccount.loginBySmsCode", loginReqData);
        let st = (res && res.state) || {};
        let sc = Number(st.code);
        let preSubs = [];
        let st214 = "";
        let mob214 = m;

        if (sc === 214) {
            const d214 = isPlainObject(res.data) ? res.data : {};
            st214 = String(d214.serviceTicket || "");
            mob214 = String(d214.mobile || m);
            const rawList = Array.isArray(d214.accountList) ? d214.accountList : [];
            preSubs = await ucFetchAllSubAccounts(cfg, dev, st214, rawList, d214.totalCount);
            if (preSubs.length === 0) {
                return { ok: false, error: "未获取到可用的九游小号列表" };
            }
            const prevCred = findChannelCredById(gs, "uc_platform", mob214) || findChannelCredById(gs, "uc_platform", m) || {};
            const target = (prevCred.accountId && preSubs.find((s) => s.subOpenId === String(prevCred.accountId))) || preSubs[0];
            res = await ucCallApi(cfg, dev, "unifiedAccount.loginBySmsCode", {
                mobile: m,
                countryCode: cc,
                smsCode: code,
                loginType: 1,
                serviceTicket: st214,
                accountId: target.subOpenId,
            });
            st = (res && res.state) || {};
            sc = Number(st.code);
        }

        if (sc === 1) {
            const d = isPlainObject(res.data) ? res.data : {};
            const sid = String(d.sid || "").trim();
            const aid = String(d.accountId || d.ucid || "").trim();
            if (!sid || !aid) return { ok: false, error: "九游未返回 sid 或 accountId" };
            const timeout = Number(d.timeout || 86400);
            const savedSt = String(d.serviceTicket || st214 || "").trim();
            const mob = String(d.mobile || mob214 || m || "").trim();
            const passportKey = mob || String(d.localId || "") || aid;
            let subAccounts = [];
            if (savedSt) {
                subAccounts = await ucFetchAllSubAccounts(cfg, dev, savedSt, null, 0);
            }
            if (preSubs.length > subAccounts.length) subAccounts = preSubs;
            if (subAccounts.length === 0 && isPlainObject(d.accountInfo) && d.accountInfo.accountId) {
                subAccounts = ucNormalizeAidList([d.accountInfo]);
            }
            const curSub = subAccounts.find((s) => s.subOpenId === aid);
            const subLabel = curSub ? curSub.nickName : (isPlainObject(d.accountInfo) ? ucFormatAidLabel(d.accountInfo, 0) : "");
            const baseNick = mob || String(d.nickName || d.userName || aid);
            const nick = subLabel && subLabel !== baseNick ? (baseNick + "-" + subLabel) : baseNick;
            saveChannelCred(gs, "uc_platform", {
                sid,
                accountId: aid,
                passportKey,
                mobile: mob,
                refreshToken: String(d.refreshToken || ""),
                serviceTicket: savedSt,
                subAccounts,
                sidExpireTime: Math.floor(Date.now() / 1000) + timeout,
                nick,
                updatedAt: Date.now(),
            });
            gs.activeMode = "uc_platform";
            saveState(state);
            const tip = subAccounts.length > 1 ? ("共 " + subAccounts.length + " 个小号，可在面板切换") : "已切换当前模式为九游";
            notify((game ? game.name : gid) + " 九游 登录成功", nick, tip);
            return { ok: true, nick };
        }
        if (sc === 112 || sc === 113 || sc === 213) {
            return ucBuildRecheckReply(state, gid, "login", sc, res, st.msg);
        }
        return { ok: false, error: String(st.msg || ("登录失败 code=" + st.code)) };
    }

    async function prepareUcSession(state, gameId, forceRefresh) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "uc_platform");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "uc_platform");
        if (!cfg || !c || (!c.sid && !c.refreshToken)) return null;
        const cred = Object.assign({}, c);
        const now = Math.floor(Date.now() / 1000);
        let diag = "cached";

        const needRefresh = Boolean(forceRefresh) || !cred.sid || !cred.accountId || (cred.sidExpireTime > 0 && now >= cred.sidExpireTime - 300);
        if (needRefresh) {
            let refreshed = false;
            let dev = null;
            if (cred.refreshToken && cred.sid) {
                try {
                    dev = await ucInitConfig(state, gid, false);
                    const res = await ucCallApi(cfg, dev, "ucid.user.refreshLogin", {
                        sid: cred.sid,
                        refreshToken: cred.refreshToken,
                    });
                    const st = (res && res.state) || {};
                    const d = isPlainObject(res && res.data) ? res.data : {};
                    if (Number(st.code) === 1 && d.sid) {
                        cred.sid = String(d.sid);
                        if (d.accountId || d.ucid) cred.accountId = String(d.accountId || d.ucid);
                        if (d.refreshToken) cred.refreshToken = String(d.refreshToken);
                        if (d.serviceTicket) cred.serviceTicket = String(d.serviceTicket);
                        cred.sidExpireTime = now + Number(d.timeout || 86400);
                        cred.updatedAt = Date.now();
                        refreshed = true;
                        diag = "rt_ok";
                    }
                } catch (_) {}
            }
            if (!refreshed && cred.serviceTicket && cred.accountId) {
                try {
                    if (!dev) dev = await ucInitConfig(state, gid, false);
                    const res = await ucLoginByServiceTicket(cfg, dev, cred.serviceTicket, cred.accountId, cred.refreshToken || "");
                    const st = (res && res.state) || {};
                    const d = isPlainObject(res && res.data) ? res.data : {};
                    if (Number(st.code) === 1 && d.sid) {
                        cred.sid = String(d.sid);
                        if (d.accountId || d.ucid) cred.accountId = String(d.accountId || d.ucid);
                        if (d.refreshToken) cred.refreshToken = String(d.refreshToken);
                        if (d.serviceTicket) cred.serviceTicket = String(d.serviceTicket);
                        cred.sidExpireTime = now + Number(d.timeout || 86400);
                        cred.updatedAt = Date.now();
                        refreshed = true;
                        diag = "st_ok";
                    }
                } catch (_) {}
            }
            if (refreshed && forceRefresh && cred.serviceTicket) {
                try {
                    if (!dev) dev = await ucInitConfig(state, gid, false);
                    const subs = await ucFetchAllSubAccounts(cfg, dev, cred.serviceTicket, null, 0);
                    if (subs.length > 0) cred.subAccounts = subs;
                } catch (_) {}
            }
            if (refreshed) {
                saveChannelCred(gs, "uc_platform", cred);
                saveState(state);
            }
        }

        if (!cred.sid || !cred.accountId) return null;
        return {
            channel: "uc_platform",
            loginChannel: String(cfg.login_channel || "uc_platform"),
            appChannel: String(cfg.app_channel || "uc_platform"),
            sdkVersion: cfg.sdk_version,
            uid: String(cred.accountId),
            session: String(cred.sid),
            escapeSlash: true,
            extraReq: { is_unisdk_guest: 0, get_access_token: "1", realname: JSON.stringify({ realname_type: 0, age: 22 }) },
            extraSeed: { realname: JSON.stringify({ realname_type: 0, age: 22 }) },
            diag,
        };
    }

    // ── Channel 8: Kuaishou / 快手 (OAuth2 + Game Cloud SDK) ──

    function ensureKuaishouDevice(state, gameId) {
        const gs = getGameState(state, gameId);
        let d = isPlainObject(gs.devices.kuaishou_new) ? gs.devices.kuaishou_new : null;
        if (!d || !d.did || !d.udid) {
            d = {
                did: "ANDROID_" + randomHex(16),
                udid: randomUuid(),
            };
            gs.devices.kuaishou_new = d;
            saveState(state);
        }
        return d;
    }

    function kuaishouCallbackPrefix(cfg) {
        const pkg = String((cfg && cfg.package_name) || "").trim();
        return pkg ? pkg + "://login/result" : "";
    }

    function kuaishouBuildLoginUrl(cfg, forceLogin) {
        const kc = CHANNEL_COMMON.kuaishou;
        const appId = String((cfg && cfg.app_id) || "").trim();
        const redirectUri = kuaishouCallbackPrefix(cfg);
        if (!appId || !redirectUri) throw new Error("缺少快手渠道参数");
        const query =
            "app_id=" + encodeURIComponent(appId) +
            "&response_type=code" +
            "&state=1234" +
            "&scope=" + encodeURIComponent(kc.defaultScope) +
            "&redirect_uri=" + encodeURIComponent(redirectUri);
        if (forceLogin) {
            const followUrl = "https://open.kuaishou.com/oauth2/web/api/redirect?" + query;
            const stsUrl = "https://open.kuaishou.com/oauth2/web/api/sts?followUrl=" + encodeURIComponent(followUrl);
            return "https://open.kuaishou.com/web/oauth/login?sid=kuaishou.oauth&callback=" + encodeURIComponent(stsUrl);
        }
        return kc.oauthAuthorizeUrl + "?" + query;
    }

    function kuaishouMatchCallbackLocation(state, loc) {
        const raw = String(loc || "").trim();
        if (!raw) return null;
        const m = /^([a-z0-9._-]+):\/\/login\/result(?:\?([^#]*))?$/i.exec(raw);
        if (!m) return null;
        const schemePkg = m[1].toLowerCase();
        const qs = m[2] || "";
        let targetGid = "";
        for (const gid of Object.keys(GAMES)) {
            const cfg = getChannelCfg(gid, "kuaishou_new");
            if (cfg && String(cfg.package_name || "").trim().toLowerCase() === schemePkg) {
                targetGid = gid;
                break;
            }
        }
        if (!targetGid) {
            const pk = state && isPlainObject(state.pendingKuaishou) ? state.pendingKuaishou : null;
            if (pk && pk.gameId && Date.now() - Number(pk.createdAt || 0) < 10 * 60 * 1000) {
                targetGid = resolveGameId(pk.gameId);
            } else {
                return null;
            }
        }
        return PANEL_BASE + "/kuaishou/callback/" + encodeURIComponent(targetGid) + (qs ? "?" + qs : "");
    }

    function kuaishouBuildHeaders(cfg, dev, contentType, gameToken, gameId) {
        const kc = CHANNEL_COMMON.kuaishou;
        const appId = String((cfg && cfg.app_id) || "").trim();
        const pkg = String((cfg && cfg.package_name) || "").trim();
        const did = String((dev && dev.did) || "").trim();
        const cookieParts = ["app_id=" + appId];
        if (did) cookieParts.push("did=" + did);
        cookieParts.push("language=zh-CN");
        if (gameToken) cookieParts.push("game_token=" + gameToken);
        if (gameId) cookieParts.push("game_id=" + gameId);

        const headers = {};
        if (contentType) headers["Content-Type"] = contentType;
        headers["Cookie"] = cookieParts.join("; ");
        headers["device-id"] = did;
        headers["kanas-device-id"] = did;
        headers["os"] = "ANDROID_PHONE";
        headers["os-version"] = "14";
        headers["device-model"] = "Pixel+6";
        headers["device-rom"] = "Android";
        headers["network-type"] = "WIFI";
        headers["sdk-version"] = kc.defaultAllinSdkVersion;
        headers["kwai-sdk-version"] = kc.defaultKwaiSdkVersion;
        headers["app-version"] = String((cfg && cfg.version_name) || "1.0.0");
        headers["app-version-code"] = String((cfg && cfg.version_code) || "100");
        headers["packageName"] = pkg;
        headers["channel"] = "ks";
        headers["user-agent"] = "game-cloud-sdk";
        headers["sdk-branch"] = "fixLoginRiskControl";
        headers["locale"] = "zh_CN";
        headers["context-app-id"] = appId;
        return headers;
    }

    function kuaishouRealnameType(certificated, adult) {
        if (!certificated) return 2;
        return adult ? 0 : 1;
    }

    function kuaishouParseUserInfo(obj) {
        if (!isPlainObject(obj)) return null;
        const nick = String(obj.user_name || "").trim();
        const hasRealnameFields = Object.prototype.hasOwnProperty.call(obj, "certificated") ||
            Object.prototype.hasOwnProperty.call(obj, "adult");
        if (!nick && !hasRealnameFields) return null;
        return {
            nick,
            certificated: obj.certificated !== false,
            adult: obj.adult !== false,
        };
    }

    async function kuaishouExchangeOauthCode(cfg, dev, code) {
        const kc = CHANNEL_COMMON.kuaishou;
        const body = JSON.stringify({ code: String(code || "") });
        const resp = await fetchDirect(
            kc.gameApiHost + kc.pathGameLogin,
            "POST",
            kuaishouBuildHeaders(cfg, dev, "application/json; charset=utf-8", "", ""),
            body
        );
        if (Number(resp.statusCode) !== 200) {
            throw new Error("快手登录接口异常 (HTTP " + resp.statusCode + ")");
        }
        let json = null;
        try { json = JSON.parse(String(resp.body || "")); } catch (_) {
            throw new Error("快手登录响应解析失败");
        }
        const result = Number(json && json.result !== undefined ? json.result : -1);
        if (result !== 1) {
            const errMsg = String((json && json.error_msg) || "").trim() ||
                (result === 100201116 ? "该快手账号已被封禁" : "快手登录失败 (code=" + result + ")");
            throw new Error(errMsg);
        }
        const gameId = String((json && json.game_id) || "").trim();
        const gameToken = String((json && json.game_token) || "").trim();
        if (!gameId || !gameToken) throw new Error("快手登录未返回有效凭据");
        return {
            gameId,
            gameToken,
            refreshToken: String((json && json.refresh_token) || "").trim(),
            userInfo: kuaishouParseUserInfo(json && json.user_info),
        };
    }

    async function kuaishouRefreshGameToken(cfg, dev, refreshToken, gameId) {
        const kc = CHANNEL_COMMON.kuaishou;
        const form = encodeForm({
            refresh_token: String(refreshToken || ""),
            game_id: String(gameId || ""),
        });
        const resp = await fetchDirect(
            kc.gameApiHost + kc.pathRefreshToken,
            "POST",
            kuaishouBuildHeaders(cfg, dev, "application/x-www-form-urlencoded", "", ""),
            form
        );
        if (Number(resp.statusCode) !== 200) {
            throw new Error("快手续期异常 (HTTP " + resp.statusCode + ")");
        }
        let json = null;
        try { json = JSON.parse(String(resp.body || "")); } catch (_) {
            throw new Error("快手续期响应解析失败");
        }
        const result = Number(json && json.result !== undefined ? json.result : -1);
        if (result !== 1) throw new Error("快手续期失败 (code=" + result + ")");
        const newToken = String((json && json.game_token) || "").trim();
        if (!newToken) throw new Error("快手续期未返回有效 token");
        return {
            gameId: String((json && json.game_id) || "").trim() || String(gameId || ""),
            gameToken: newToken,
            refreshToken: String((json && json.refresh_token) || "").trim(),
            userInfo: kuaishouParseUserInfo(json && json.user_info),
        };
    }

    async function kuaishouQueryUserInfo(cfg, dev, gameId, gameToken) {
        const kc = CHANNEL_COMMON.kuaishou;
        const url = kc.gameApiHost + kc.pathUserInfo + "?game_id=" + encodeURIComponent(String(gameId || ""));
        const resp = await fetchDirect(
            url,
            "GET",
            kuaishouBuildHeaders(cfg, dev, "", gameToken, gameId)
        );
        if (Number(resp.statusCode) !== 200) return null;
        let json = null;
        try { json = JSON.parse(String(resp.body || "")); } catch (_) { return null; }
        if (Number(json && json.result !== undefined ? json.result : -1) !== 1) return null;
        return kuaishouParseUserInfo(json);
    }

    async function handleKuaishouCallback(state, gameId, q) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "kuaishou_new");
        if (!cfg) return { ok: false, gameId: gid, error: "当前游戏未配置快手渠道" };
        const code = String((q && q.code) || "").trim();
        if (!code) {
            const errMsg = String((q && (q.error_description || q.error)) || "快手授权失败：未获取到授权码").trim();
            return { ok: false, gameId: gid, error: errMsg };
        }
        try {
            const dev = ensureKuaishouDevice(state, gid);
            const loginRes = await kuaishouExchangeOauthCode(cfg, dev, code);
            let userInfo = loginRes.userInfo;
            if (!userInfo) {
                try {
                    userInfo = await kuaishouQueryUserInfo(cfg, dev, loginRes.gameId, loginRes.gameToken);
                } catch (_) {
                    userInfo = null;
                }
            }
            if (!userInfo) userInfo = { nick: "", certificated: true, adult: true };
            const nick = userInfo.nick || loginRes.gameId;
            const gs = getGameState(state, gid);
            const prevEntry = getChannelBucket(gs, "kuaishou_new").list.find((e) => e.id === loginRes.gameId);
            const prevRefresh = prevEntry && isPlainObject(prevEntry.cred) ? String(prevEntry.cred.refreshToken || "") : "";
            saveChannelCred(gs, "kuaishou_new", {
                gameId: loginRes.gameId,
                gameToken: loginRes.gameToken,
                refreshToken: loginRes.refreshToken || prevRefresh,
                nick,
                certificated: Boolean(userInfo.certificated),
                adult: Boolean(userInfo.adult),
                realnameType: kuaishouRealnameType(userInfo.certificated, userInfo.adult),
                updatedAt: Date.now(),
            });
            gs.activeMode = "kuaishou_new";
            state.panelGame = gid;
            delete state.pendingKuaishou;
            saveState(state);
            notify((game ? game.name : gid) + " 快手 登录成功", nick, "已切换当前模式为快手");
            return { ok: true, gameId: gid, nick };
        } catch (err) {
            return { ok: false, gameId: gid, error: formatErr(err) };
        }
    }

    async function prepareKuaishouSession(state, gameId, forceRefresh) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "kuaishou_new");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "kuaishou_new");
        if (!cfg || !c) return null;
        const appId = String(cfg.app_id || "").trim();
        const pkg = String(cfg.package_name || "").trim();
        if (!appId || !pkg) return null;

        const kc = CHANNEL_COMMON.kuaishou;
        const dev = ensureKuaishouDevice(state, gid);
        const cred = Object.assign({}, c);

        let ksGameId = String(cred.gameId || "").trim();
        let gameToken = String(cred.gameToken || "").trim();
        let refreshToken = String(cred.refreshToken || "").trim();
        let nick = String(cred.nick || "").trim();
        let realnameType = Number.isFinite(Number(cred.realnameType)) ? Number(cred.realnameType) : 0;
        let diag = "kuaishou_cached";

        if (!ksGameId || !gameToken) return null;

        if (refreshToken) {
            try {
                const refreshed = await kuaishouRefreshGameToken(cfg, dev, refreshToken, ksGameId);
                if (refreshed.gameId) ksGameId = refreshed.gameId;
                gameToken = refreshed.gameToken;
                if (refreshed.refreshToken) refreshToken = refreshed.refreshToken;
                if (refreshed.userInfo) {
                    if (refreshed.userInfo.nick) nick = refreshed.userInfo.nick;
                    realnameType = kuaishouRealnameType(refreshed.userInfo.certificated, refreshed.userInfo.adult);
                    cred.certificated = Boolean(refreshed.userInfo.certificated);
                    cred.adult = Boolean(refreshed.userInfo.adult);
                    cred.realnameType = realnameType;
                }
                cred.gameId = ksGameId;
                cred.gameToken = gameToken;
                cred.refreshToken = refreshToken;
                if (nick) cred.nick = nick;
                cred.updatedAt = Date.now();
                saveChannelCred(gs, "kuaishou_new", cred);
                saveState(state);
                diag = "kuaishou_refreshed";
            } catch (_) {}
        } else if (forceRefresh) {
            try {
                const ui = await kuaishouQueryUserInfo(cfg, dev, ksGameId, gameToken);
                if (ui) {
                    if (ui.nick) { nick = ui.nick; cred.nick = nick; }
                    realnameType = kuaishouRealnameType(ui.certificated, ui.adult);
                    cred.certificated = Boolean(ui.certificated);
                    cred.adult = Boolean(ui.adult);
                    cred.realnameType = realnameType;
                    cred.updatedAt = Date.now();
                    saveChannelCred(gs, "kuaishou_new", cred);
                    saveState(state);
                    diag = "kuaishou_info_ok";
                }
            } catch (_) {}
        }

        const loginCh = String(cfg.login_channel || "kuaishou_new");
        const appCh = String(cfg.app_channel || kc.defaultAppChannel);
        const realname = JSON.stringify({ realname_type: realnameType });
        return {
            channel: "kuaishou_new",
            loginChannel: loginCh,
            appChannel: appCh,
            sdkVersion: String(cfg.sdk_version || kc.defaultSdkVersion),
            uid: ksGameId,
            session: gameToken,
            escapeSlash: true,
            extraReq: { is_unisdk_guest: 0, get_access_token: "1", realname },
            extraSeed: { realname },
            diag,
        };
    }

    function handleKuaishouOauthResponse() {
        const state = loadState();
        const loc = getHeader($response.headers, "Location");
        if (loc) {
            const cbUrl = kuaishouMatchCallbackLocation(state, loc);
            if (cbUrl) {
                const hdrs = Object.assign({}, $response.headers || {});
                const locKey = findHeaderKey(hdrs, "Location") || "Location";
                hdrs[locKey] = cbUrl;
                return doneOnce({ headers: hdrs });
            }
        }
        if (typeof $response.body === "string" && $response.body.trim().startsWith("{")) {
            try {
                const obj = JSON.parse($response.body);
                if (isPlainObject(obj) && typeof obj.location === "string") {
                    const cbUrl = kuaishouMatchCallbackLocation(state, obj.location);
                    if (cbUrl) {
                        obj.location = cbUrl;
                        const out = JSON.stringify(obj);
                        const hdrs = Object.assign({}, $response.headers || {});
                        for (const k of Object.keys(hdrs)) {
                            if (/^(?:content-length|content-encoding|transfer-encoding)$/i.test(k)) delete hdrs[k];
                        }
                        hdrs["Content-Length"] = String(utf8ToBytes(out).length);
                        return doneOnce({ headers: hdrs, body: out });
                    }
                }
            } catch (_) {}
        }
        return doneOnce({});
    }

    // ── Channel 9: 233 乐园 (AES-128-ECB + Direct 233leyuan) ──

    function ensureM233Device(state, gameId) {
        const gs = getGameState(state, gameId);
        const prev = isPlainObject(gs.devices.m233) ? gs.devices.m233 : null;
        if (prev && prev.udid && prev.imei && String(prev.onlyId || "").length >= 16) return prev;
        const dev = {
            udid: randomUuid(),
            imei: "86" + randomDigits(13),
            onlyId: randomHex(16),
            model: "ALN-AL00",
            brand: "huawei",
        };
        gs.devices.m233 = dev;
        saveState(state);
        return dev;
    }

    function m233EncryptKey(onlyId) {
        const s = String(onlyId || "");
        let out = "";
        for (let i = 0; i < s.length && out.length < 16; i += 2) out += s[i];
        while (out.length < 16) out += "0";
        return new Uint8Array(utf8ToBytes(out));
    }

    function m233DecryptKey(onlyId) {
        const s = String(onlyId || "");
        let odd = "";
        for (let i = 1; i < s.length && odd.length < 16; i += 2) odd += s[i];
        let rev = odd.split("").reverse().join("");
        while (rev.length < 16) rev += "0";
        return new Uint8Array(utf8ToBytes(rev));
    }

    async function m233CombinePost(cfg, dev, path, bodyObj, extraHeaders) {
        const mc = CHANNEL_COMMON.m233;
        const onlyId = String(dev.onlyId || "");
        const headers = Object.assign({
            appKey: String(cfg.app_key || "").trim(),
            cpId: String(cfg.cp_id || "").trim() || mc.defaultCpId,
            gamePackageName: String(cfg.package_name || "").trim(),
            selfPackageName: "com.meta.box",
            appVersionCode: "0",
            gameVersionCode: String(cfg.version_code !== undefined ? cfg.version_code : mc.defaultVersionCode),
            sdkVersion: String(cfg.mpg_sdk_version || mc.defaultMpgSdkVersion),
            onlyId,
            env: "system",
            metapaychannel: "",
            "Content-Type": "text/plain",
            "Ed-Version": mc.edVersion,
        }, extraHeaders || {});

        const plainBytes = new Uint8Array(utf8ToBytes(JSON.stringify(bodyObj || {})));
        const encryptedBody = base64EncodeBytes(aes128EcbEncrypt(plainBytes, m233EncryptKey(onlyId)));
        const resp = await fetchDirect(mc.combineBaseUrl + path, "POST", headers, encryptedBody);
        const rawText = String(resp.body || "").trim();
        if (!rawText) throw new Error("233 乐园服务返回空响应 (HTTP " + resp.statusCode + ")");

        const edVer = getHeader(resp.headers, "Ed-Version").trim();
        let jsonText = rawText;
        if (edVer.toUpperCase() === mc.edVersion || !rawText.startsWith("{")) {
            try {
                const cipher = base64DecodeBytes(rawText);
                jsonText = bytesToUtf8(aes128EcbDecrypt(cipher, m233DecryptKey(onlyId)));
            } catch (_) {
                jsonText = rawText;
            }
        }
        let root = null;
        try { root = JSON.parse(jsonText); } catch (_) {
            throw new Error("233 乐园服务响应解析失败 (HTTP " + resp.statusCode + ")");
        }
        const code = Number(root && root.code !== undefined ? root.code : -1);
        if (code !== 200) {
            throw new Error(String((root && root.message) || ("233 乐园校验失败 (code=" + code + ")")));
        }
        if (!isPlainObject(root && root.data)) throw new Error("233 乐园服务响应缺少 data");
        return root.data;
    }

    function m233ParseAccount(data, fallbackCombineToken) {
        const myInfo = isPlainObject(data && data.myInfo) ? data.myInfo : null;
        const uuid = String((myInfo && myInfo.uuid) || (data && data.uuid) || "").trim();
        const sessionId = String((myInfo && myInfo.sessionId) || "").trim();
        const combineToken = String((data && data.combineToken) || "").trim() || String(fallbackCombineToken || "");
        const nickname = String((myInfo && myInfo.nickname) || "").trim();
        const isRealName = Boolean(myInfo && myInfo.bindIdCard === true);
        const age = Number((myInfo && myInfo.age) || 0) || 0;
        if (!uuid || !sessionId) throw new Error("233 乐园未返回有效会话凭据");
        return { uuid, combineToken, sessionId, nickname, isRealName, age };
    }

    async function m233ExchangeSsoToken(cfg, dev, authToken) {
        const data = await m233CombinePost(cfg, dev, CHANNEL_COMMON.m233.pathSsoCheck, { authToken });
        return m233ParseAccount(data, "");
    }

    async function m233RefreshAccount(cfg, dev, uuid, combineToken, sessionId) {
        if (combineToken) {
            try {
                const data = await m233CombinePost(cfg, dev, CHANNEL_COMMON.m233.pathAccountCheck, {}, {
                    uuid,
                    Authorization: combineToken,
                });
                return m233ParseAccount(data, combineToken);
            } catch (err) {
                if (!sessionId) throw err;
            }
        }
        if (sessionId) {
            const data = await m233CombinePost(cfg, dev, CHANNEL_COMMON.m233.pathAccountCheck, {}, {
                uuid,
                sessionId,
            });
            return m233ParseAccount(data, combineToken);
        }
        throw new Error("233 乐园缺少续期凭据");
    }

    async function m233AppRequest(dev, path, bodyObj, opts) {
        const mc = CHANNEL_COMMON.m233;
        const onlyId = String((dev && dev.onlyId) || "");
        if (!onlyId) throw new Error("233 乐园设备标识缺失");
        const encrypted = Boolean(opts && opts.encrypted);
        const headers = Object.assign({
            uuid: "",
            onlyId,
            appVersionCode: mc.appVersionCode,
            channelId: "official",
            apkChannelId: "official",
            iosAndroid: "a",
            selfPackageName: "com.meta.box",
            supportAbi: "2",
            appAbi: "2",
            deviceBrand: String((dev && dev.brand) || "huawei"),
            deviceModel: String((dev && dev.model) || "ALN-AL00"),
            systemVersion: "13",
            systemVersionCode: "33",
            "Content-Type": encrypted ? "text/plain" : "application/json; charset=UTF-8",
            Accept: "application/json",
        }, (opts && opts.headers) || {});
        if (encrypted) headers["Ed-Version"] = mc.edVersion;

        const bodyText = JSON.stringify(bodyObj || {});
        const reqBody = encrypted
            ? base64EncodeBytes(aes128EcbEncrypt(new Uint8Array(utf8ToBytes(bodyText)), m233EncryptKey(onlyId)))
            : bodyText;
        const resp = await fetchDirect(mc.appApiBaseUrl + path, "POST", headers, reqBody);
        const rawText = String(resp.body || "").trim();
        if (!rawText) throw new Error("233 乐园主服务返回空响应 (HTTP " + resp.statusCode + ")");

        const ct = getHeader(resp.headers, "Content-Type").toLowerCase();
        const edVer = getHeader(resp.headers, "Ed-Version").trim().toUpperCase();
        let jsonText = rawText;
        if (edVer === mc.edVersion || ct.indexOf("text/plain") === 0 || !rawText.startsWith("{")) {
            try {
                jsonText = bytesToUtf8(aes128EcbDecrypt(base64DecodeBytes(rawText), m233DecryptKey(onlyId)));
            } catch (_) {
                jsonText = rawText;
            }
        }
        let root = null;
        try { root = JSON.parse(jsonText); } catch (_) {
            throw new Error("233 乐园主服务响应解析失败 (HTTP " + resp.statusCode + ")");
        }
        return {
            code: Number(root && root.code !== undefined ? root.code : -1),
            message: String((root && root.message) || ""),
            data: root ? root.data : null,
        };
    }

    async function m233AppPost(dev, path, bodyObj, opts) {
        const res = await m233AppRequest(dev, path, bodyObj, opts);
        if (res.code !== 200) {
            throw new Error(String(res.message || "请求失败") + " (code=" + res.code + ")");
        }
        return res.data;
    }

    function m233PngDims(b64) {
        try {
            const b = base64DecodeBytes(String(b64 || ""));
            if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
                const w = ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0;
                const h = ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0;
                if (w > 0 && h > 0) return { width: w, height: h };
            }
        } catch (_) {}
        return { width: 0, height: 0 };
    }

    async function m233CaptchaCreate(state, gameId) {
        const gid = resolveGameId(gameId);
        if (!getChannelCfg(gid, "m233")) return { ok: false, error: "当前游戏未配置 233 乐园渠道" };
        const mc = CHANNEL_COMMON.m233;
        const dev = ensureM233Device(state, gid);
        const res = await m233AppRequest(dev, mc.pathCaptchaCreate, {
            bizCode: mc.captchaBizCode,
            type: mc.captchaType,
        }, { encrypted: true });
        if (res.code !== 200 || !isPlainObject(res.data)) {
            return { ok: false, error: res.message || ("获取滑块验证码失败 (code=" + res.code + ")") };
        }
        const d = res.data;
        const param = isPlainObject(d.param) ? d.param : {};
        const image = String(d.image || "");
        const blockImage = String(param.blockImage || "");
        if (!image || !blockImage) return { ok: false, error: "滑块验证码数据不完整" };
        const bgDims = m233PngDims(image);
        const pieceDims = m233PngDims(blockImage);
        return {
            ok: true,
            token: String(d.token || ""),
            bg: "data:image/png;base64," + image,
            piece: "data:image/png;base64," + blockImage,
            bgWidth: bgDims.width || 310,
            bgHeight: bgDims.height || 155,
            pieceWidth: pieceDims.width || 47,
            pieceHeight: pieceDims.height || 155,
        };
    }

    async function m233CaptchaVerify(state, gameId, token, x) {
        const gid = resolveGameId(gameId);
        if (!getChannelCfg(gid, "m233")) return { ok: false, error: "当前游戏未配置 233 乐园渠道" };
        const tk = String(token || "").trim();
        const numX = Number(x);
        if (!tk) return { ok: false, error: "滑块验证凭证缺失" };
        if (!isFinite(numX) || numX < 0) return { ok: false, error: "滑块位置无效" };
        const dev = ensureM233Device(state, gid);
        const rounded = Math.round(numX * 10) / 10;
        const xStr = Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded);
        const res = await m233AppRequest(dev, CHANNEL_COMMON.m233.pathCaptchaVerify, {
            token: tk,
            points: "{\"x\":" + xStr + ",\"y\":5.0}",
        }, { encrypted: true });
        if (res.code !== 200 || !isPlainObject(res.data)) {
            return { ok: false, error: res.message || ("滑块验证失败 (code=" + res.code + ")") };
        }
        const vt = String(res.data.verificationToken || "").trim();
        if (!vt) return { ok: false, error: "滑块验证未返回凭证" };
        return { ok: true, verificationToken: vt };
    }

    async function m233RenewAppToken(dev, accessToken, refreshToken) {
        const mc = CHANNEL_COMMON.m233;
        const rt = String(refreshToken || "").trim();
        if (!rt) throw new Error("233 乐园缺少 refreshToken");
        const data = await m233AppPost(dev, mc.pathAppTokenRenew, {
            accessToken: String(accessToken || "").trim(),
            refreshToken: rt,
        }, { headers: { isAuthorizable: "false" } });
        const newAt = String((data && data.accessToken) || "").trim();
        const newRt = String((data && data.refreshToken) || "").trim();
        const expire = Number((data && data.accessTokenExpire) || 0);
        if (!newAt) throw new Error("233 乐园刷新 accessToken 失败");
        return { accessToken: newAt, refreshToken: newRt, accessTokenExpire: expire };
    }

    async function m233RefreshViaAppToken(cfg, dev, accessToken) {
        const mc = CHANNEL_COMMON.m233;
        const appKey = String(cfg.app_key || "").trim();
        const pkg = String(cfg.package_name || "").trim();
        const at = String(accessToken || "").trim();
        if (!appKey || !pkg || !at) throw new Error("233 乐园缺少主 App 授权凭据");

        const checkResp = await fetchDirect(mc.ssoBaseUrl + mc.pathEmpowerCheck, "POST", {
            "Content-Type": "application/json",
            Accept: "application/json",
            appKey,
        }, JSON.stringify({ selfPkgName: pkg, biz: "game" }));
        let checkRoot = null;
        try { checkRoot = JSON.parse(checkResp.body || "{}"); } catch (_) {}
        const tempToken = String((checkRoot && checkRoot.data && checkRoot.data.tempToken) || "").trim();
        if (!checkRoot || Number(checkRoot.code) !== 200 || !tempToken) {
            throw new Error("233 乐园授权校验失败 (" + String((checkRoot && checkRoot.message) || ("HTTP " + checkResp.statusCode)) + ")");
        }

        const tokResp = await fetchDirect(mc.ssoBaseUrl + mc.pathEmpowerToken, "POST", {
            "Content-Type": "application/json",
            Accept: "application/json",
            appKey,
        }, JSON.stringify({
            tempToken,
            userAuthToken: at,
            permissionList: ["user_info"],
        }));
        let tokRoot = null;
        try { tokRoot = JSON.parse(tokResp.body || "{}"); } catch (_) {}
        const authToken = String((tokRoot && tokRoot.data && tokRoot.data.authToken) || "").trim();
        if (!tokRoot || Number(tokRoot.code) !== 200 || !authToken) {
            throw new Error("233 乐园换取授权码失败 (" + String((tokRoot && tokRoot.message) || ("HTTP " + tokResp.statusCode)) + ")");
        }

        return m233ExchangeSsoToken(cfg, dev, authToken);
    }

    async function m233AppSendSms(state, gameId, mobile, verificationToken) {
        const gid = resolveGameId(gameId);
        if (!getChannelCfg(gid, "m233")) return { ok: false, error: "当前游戏未配置 233 乐园渠道" };
        const phone = String(mobile || "").trim();
        if (!/^1\d{10}$/.test(phone)) return { ok: false, error: "请输入正确的 11 位手机号" };
        const dev = ensureM233Device(state, gid);
        const body = { phoneNumber: phone };
        const vt = String(verificationToken || "").trim();
        if (vt) body.verificationToken = vt;
        const res = await m233AppRequest(dev, CHANNEL_COMMON.m233.pathAppSendSms, body);
        if (res.code === 151000) {
            return { ok: false, needCaptcha: true, error: res.message || "请完成滑块验证" };
        }
        if (res.code !== 200) {
            return { ok: false, error: String(res.message || "发送验证码失败") + " (code=" + res.code + ")" };
        }
        if (!isPlainObject(res.data) || res.data.success === false) {
            return { ok: false, error: res.message || "验证码发送失败" };
        }
        return { ok: true, length: Number(res.data.length) === 4 ? 4 : 6 };
    }

    async function m233AppLoginBySms(state, gameId, mobile, smsCode) {
        const gid = resolveGameId(gameId);
        const game = getGame(gid);
        const cfg = getChannelCfg(gid, "m233");
        if (!cfg) return { ok: false, error: "当前游戏未配置 233 乐园渠道" };
        const phone = String(mobile || "").trim();
        const code = String(smsCode || "").trim();
        if (!/^1\d{10}$/.test(phone)) return { ok: false, error: "请输入正确的 11 位手机号" };
        if (!code) return { ok: false, error: "请输入短信验证码" };

        const dev = ensureM233Device(state, gid);
        const loginData = await m233AppPost(dev, CHANNEL_COMMON.m233.pathAppPhoneLogin, {
            phone,
            phoneCode: code,
            enableDoubleToken: true,
        });
        const accessToken = String((loginData && loginData.accessToken) || "").trim();
        const refreshToken = String((loginData && loginData.refreshToken) || "").trim();
        const accessTokenExpire = Number((loginData && loginData.accessTokenExpire) || 0);
        if (!accessToken) return { ok: false, error: "233 乐园登录未返回 accessToken" };

        const account = await m233RefreshViaAppToken(cfg, dev, accessToken);
        const nick = account.nickname || String((loginData && loginData.myInfo && loginData.myInfo.nickname) || "") || account.uuid;
        const gs = getGameState(state, gid);
        saveChannelCred(gs, "m233", {
            m233Uuid: account.uuid,
            m233CombineToken: account.combineToken,
            m233SessionId: account.sessionId,
            m233AccessToken: accessToken,
            m233RefreshToken: refreshToken,
            m233AccessTokenExpire: accessTokenExpire,
            m233Nickname: account.nickname,
            m233IsRealName: account.isRealName,
            m233Age: account.age,
            nick,
            updatedAt: Date.now(),
        });
        gs.activeMode = "m233";
        state.panelGame = gid;
        saveState(state);
        notify((game ? game.name : gid) + " 233 乐园 登录成功", nick, "已切换当前模式为 233 乐园");
        return { ok: true, gameId: gid, nick };
    }

    async function prepareM233Session(state, gameId, opts) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "m233");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "m233");
        if (!cfg || !c) return null;
        const appKey = String(cfg.app_key || "").trim();
        if (!appKey) return null;

        const mc = CHANNEL_COMMON.m233;
        const dev = ensureM233Device(state, gid);
        const cred = Object.assign({}, c);

        let uuid = String(cred.m233Uuid || "");
        let sessionId = String(cred.m233SessionId || "");
        let nick = String(cred.nick || "");
        let diag = "m233_direct_cached";

        const combineToken = String(cred.m233CombineToken || "");
        let appAccessToken = String(cred.m233AccessToken || "");
        let appRefreshToken = String(cred.m233RefreshToken || "");
        let appAccessExpire = Number(cred.m233AccessTokenExpire || 0);
        let refreshed = null;
        let refreshErr = "";

        if (uuid && (combineToken || sessionId)) {
            try {
                refreshed = await m233RefreshAccount(cfg, dev, uuid, combineToken, sessionId);
                diag = "m233_direct_refresh_ok";
            } catch (err) {
                refreshErr = formatErr(err);
                log("m233_refresh_fail", "gid=" + gid + " err=" + refreshErr);
            }
        }
        if (!refreshed && (appAccessToken || appRefreshToken)) {
            const nowMs = Date.now();
            const expMs = appAccessExpire > 0 && appAccessExpire < 1e12 ? appAccessExpire * 1000 : appAccessExpire;
            let renewed = false;
            const doRenew = async () => {
                const r = await m233RenewAppToken(dev, appAccessToken, appRefreshToken);
                appAccessToken = r.accessToken;
                appAccessExpire = r.accessTokenExpire;
                cred.m233AccessToken = appAccessToken;
                if (r.refreshToken) {
                    appRefreshToken = r.refreshToken;
                    cred.m233RefreshToken = r.refreshToken;
                }
                cred.m233AccessTokenExpire = appAccessExpire;
                renewed = true;
            };
            if (appRefreshToken && (!appAccessToken || (expMs > 0 && nowMs >= expMs - 300000))) {
                try {
                    await doRenew();
                } catch (err) {
                    refreshErr = formatErr(err);
                    log("m233_app_renew_fail", "gid=" + gid + " err=" + refreshErr);
                }
            }
            if (appAccessToken) {
                try {
                    refreshed = await m233RefreshViaAppToken(cfg, dev, appAccessToken);
                    diag = renewed ? "m233_app_renew_ok" : "m233_app_token_ok";
                    refreshErr = "";
                } catch (err) {
                    refreshErr = formatErr(err);
                    log("m233_app_empower_fail", "gid=" + gid + " err=" + refreshErr);
                    if (!renewed && appRefreshToken) {
                        try {
                            await doRenew();
                            refreshed = await m233RefreshViaAppToken(cfg, dev, appAccessToken);
                            diag = "m233_app_renew_retry_ok";
                            refreshErr = "";
                        } catch (err2) {
                            refreshErr = formatErr(err2);
                            log("m233_app_renew_retry_fail", "gid=" + gid + " err=" + refreshErr);
                        }
                    }
                }
            }
        }
        if (refreshed) {
            uuid = refreshed.uuid;
            sessionId = refreshed.sessionId;
            if (refreshed.nickname) nick = refreshed.nickname;
            else if (!nick) nick = uuid;
            cred.m233Uuid = refreshed.uuid;
            if (refreshed.combineToken) cred.m233CombineToken = refreshed.combineToken;
            cred.m233SessionId = refreshed.sessionId;
            if (refreshed.nickname) cred.m233Nickname = refreshed.nickname;
            cred.m233IsRealName = refreshed.isRealName;
            cred.m233Age = refreshed.age;
            cred.nick = nick;
            cred.updatedAt = Date.now();
            saveChannelCred(gs, "m233", cred);
            saveState(state);
        } else if (!(opts && opts.silent) && refreshErr && /401|402|身份验证失败|过期|失效|token/i.test(refreshErr)) {
            const game = getGame(gid);
            notify((game ? game.name : gid) + " 233 乐园登录已过期", nick || uuid, "请回控制台重新短信登录 233 乐园");
        }

        if (!uuid || !sessionId) return null;
        const loginCh = String(cfg.login_channel || mc.defaultLoginChannel);
        const appCh = String(cfg.app_channel || mc.defaultAppChannel);
        const age = Number(cred.m233Age || 0) > 0 ? Number(cred.m233Age) : 22;
        const realname = JSON.stringify({ realname_type: 0, age });
        return {
            channel: "m233",
            loginChannel: loginCh,
            appChannel: appCh,
            sdkVersion: cfg.sdk_version || "3.2.22",
            uid: uuid,
            session: sessionId,
            escapeSlash: true,
            extraReq: { is_unisdk_guest: 0, get_access_token: "1", realname },
            extraSeed: { realname },
            diag,
        };
    }

    async function verifyMyAppQqSession(state, gameId) {
        const gid = resolveGameId(gameId);
        const cfg = getChannelCfg(gid, "myapp_qq");
        const gs = getGameState(state, gid);
        const c = getChannelCred(gs, "myapp_qq");
        if (!cfg || !c) return { ok: true, status: "expired", message: "未找到 QQ 登录凭据，请重新登录" };
        const openid = String(c.openid || "").trim();
        const atk = String(c.atk || "").trim();
        const qqAppId = String(cfg.offer_id || "").trim();
        if (!openid || !atk || !qqAppId) {
            return { ok: true, status: "expired", message: "QQ 登录凭据不完整，请重新登录" };
        }
        return withIoRecorder(async (io) => {
            try {
                const resp = await fetchDirect(
                    "https://graph.qq.com/user/get_user_info?" + encodeForm({
                        access_token: atk,
                        oauth_consumer_key: qqAppId,
                        openid,
                    }),
                    "GET", {}
                );
                let json = null;
                try { json = JSON.parse(resp.body || "{}"); } catch (_) {}
                if (Number(resp.statusCode) >= 200 && Number(resp.statusCode) < 300 && json && Number(json.ret) === 0) {
                    const cred = Object.assign({}, c);
                    const nick = String(json.nickname || "").trim() || String(cred.nick || "").trim() || openid;
                    cred.nick = nick;
                    cred.updatedAt = Date.now();
                    saveChannelCred(gs, "myapp_qq", cred);
                    saveState(state);
                    return { ok: true, status: "valid", nick, diag: "qq_info_ok", message: "凭证有效" };
                }
                return { ok: true, status: "expired", message: "QQ 授权已过期或失效，请重新登录" };
            } catch (_) {
                if (io.httpResponses === 0 && io.ioErrors > 0) {
                    return { ok: true, status: "network_error", message: "网络连接异常，请检查网络后重试" };
                }
                return { ok: true, status: "expired", message: "QQ 授权校验失败，请重新登录" };
            }
        });
    }

    function isLiveRefreshDiag(channelId, diag) {
        if (channelId === "oppo") return true;
        const d = String(diag || "");
        return Boolean(d) && d !== "cached" && !d.endsWith("_cached");
    }

    async function verifyChannelSession(state, gameId, channelId) {
        const gid = resolveGameId(gameId);
        const ch = String(channelId || "").trim();
        const cfg = getChannelCfg(gid, ch);
        if (!cfg) return { ok: false, error: "当前游戏未配置该渠道" };
        const gs = getGameState(state, gid);
        const bucket = getChannelBucket(gs, ch);
        const cred = getChannelCred(gs, ch);
        if (!cred) return { ok: false, error: "该渠道尚未登录" };
        const accountId = bucket.activeId || "";
        if (ch === "myapp_qq") {
            const r = await verifyMyAppQqSession(state, gid);
            r.channel = ch;
            r.accountId = accountId;
            return r;
        }
        return withIoRecorder(async (io) => {
            let session = null;
            try {
                if (ch === "4399com") session = await prepare4399Session(state, gid);
                else if (ch === "bilibili_sdk") session = await prepareBiliSession(state, gid);
                else if (ch === "huawei") session = await prepareHuaweiSession(state, gid, true);
                else if (ch === "honor_sdk") session = await prepareHonorSession(state, gid);
                else if (ch === "nearme_vivo") session = await prepareVivoSession(state, gid, true);
                else if (ch === "oppo") session = await prepareOppoSession(state, gid);
                else if (ch === "myapp") session = await prepareMyAppSession(state, gid, true);
                else if (ch === "uc_platform") session = await prepareUcSession(state, gid, true);
                else if (ch === "kuaishou_new") session = await prepareKuaishouSession(state, gid, true);
                else if (ch === "m233") session = await prepareM233Session(state, gid, { silent: true });
                else return { ok: false, error: "不支持检测该渠道" };
            } catch (_) {
                session = null;
            }
            const liveVerified = Boolean(session) && isLiveRefreshDiag(ch, session.diag);
            if (liveVerified) {
                const latest = getChannelCred(gs, ch) || cred;
                const nick = String((latest && latest.nick) || "").trim();
                return {
                    ok: true,
                    status: "valid",
                    channel: ch,
                    accountId,
                    nick,
                    diag: String(session.diag || ""),
                    message: (Array.isArray(latest && latest.subAccounts) && latest.subAccounts.length > 0)
                        ? ("凭证有效，已同步 " + latest.subAccounts.length + " 个小号")
                        : "凭证有效，已自动续期",
                };
            }
            if (io.httpResponses === 0 && io.ioErrors > 0) {
                return {
                    ok: true,
                    status: "network_error",
                    channel: ch,
                    accountId,
                    message: "网络连接异常，请检查网络后重试",
                };
            }
            return {
                ok: true,
                status: "expired",
                channel: ch,
                accountId,
                message: "凭证已过期或失效，请重新登录",
            };
        });
    }



    function fetchWithTimeout(url, method, headers, timeoutMs) {
        const p = fetchDirect(url, method, headers);
        if (typeof setTimeout !== "function" || !(timeoutMs > 0)) return p;
        return new Promise((resolve, reject) => {
            let settled = false;
            let t = null;
            try {
                t = setTimeout(() => {
                    if (!settled) { settled = true; reject(new Error("timeout")); }
                }, timeoutMs);
            } catch (_) {
                p.then(resolve, reject);
                return;
            }
            p.then((v) => {
                if (!settled) {
                    settled = true;
                    try { if (typeof clearTimeout === "function" && t !== null && t !== undefined) clearTimeout(t); } catch (_) {}
                    resolve(v);
                }
            }, (e) => {
                if (!settled) {
                    settled = true;
                    try { if (typeof clearTimeout === "function" && t !== null && t !== undefined) clearTimeout(t); } catch (_) {}
                    reject(e);
                }
            });
        });
    }

    function compareSemver(a, b) {
        const pa = String(a || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
        const pb = String(b || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
        for (let i = 0; i < 3; i++) {
            const d = (pa[i] || 0) - (pb[i] || 0);
            if (d !== 0) return d > 0 ? 1 : -1;
        }
        return 0;
    }

    async function checkScriptUpdate(state, force) {
        const now = Date.now();
        let dirty = false;
        let data = null;
        if (
            !force &&
            isPlainObject(state.updateCache) &&
            isPlainObject(state.updateCache.data) &&
            now - Number(state.updateCache.checkedAt || 0) < UPDATE_CHECK_TTL_MS &&
            compareSemver(SCRIPT_VERSION, state.updateCache.data.version) <= 0
        ) {
            data = state.updateCache.data;
        } else {
            let fetchedCache = null;
            for (const ep of VERSION_CHECK_ENDPOINTS) {
                try {
                    const resp = await fetchWithTimeout(ep.url, "GET", ep.headers, 5000);
                    if (Number(resp.statusCode) >= 200 && Number(resp.statusCode) < 300) {
                        let parsed = JSON.parse(resp.body || "{}");
                        if (isPlainObject(parsed) && typeof parsed.content === "string" && parsed.encoding === "base64") {
                            parsed = JSON.parse(base64DecodeUtf8(parsed.content.replace(/\s+/g, "")));
                        }
                        if (isPlainObject(parsed) && parsed.version) {
                            fetchedCache = { checkedAt: now, data: parsed, source: ep.label };
                            break;
                        }
                    }
                } catch (_) {}
            }

            // Panel settings and dismissals may have changed while waiting for the network.
            const previousCheck = state.updateCache && state.updateCache.checkedAt;
            state = loadState();
            const cache = state.updateCache;
            if (cache && cache.checkedAt !== previousCheck && cache.checkedAt >= now && isPlainObject(cache.data)) {
                data = cache.data;
            } else if (fetchedCache) {
                state.updateCache = fetchedCache;
                data = fetchedCache.data;
                dirty = true;
            }
        }
        if (!state.lastSeenVersion) {
            state.lastSeenVersion = SCRIPT_VERSION;
            dirty = true;
        }
        const prevSeen = state.lastSeenVersion;
        if (!isPlainObject(data)) {
            if (dirty) saveState(state);
            return { ok: true, currentVersion: SCRIPT_VERSION, platform: PLATFORM_ID, hasUpdate: false };
        }
        const latestVer = String(data.version || "").trim();
        const notifyVer = String(data.notifyVersion || "").trim();
        const dismissed = String(state.dismissedNotifyVersion || "").trim();
        const configRequired = Boolean(data.configRequired);
        const notDismissed = !dismissed || compareSemver(notifyVer, dismissed) > 0;
        const jsOutdated = Boolean(notifyVer && compareSemver(notifyVer, SCRIPT_VERSION) > 0);
        const latestOutdated = Boolean(latestVer && compareSemver(latestVer, SCRIPT_VERSION) > 0);
        const proxypinConfigNotice = Boolean(
            PLATFORM_ID === "proxypin" &&
            configRequired &&
            notifyVer &&
            compareSemver(notifyVer, prevSeen) > 0
        );
        const hasUpdate = Boolean(
            force
                ? (latestOutdated || proxypinConfigNotice)
                : (notDismissed && (jsOutdated || proxypinConfigNotice))
        );
        if (!hasUpdate && compareSemver(SCRIPT_VERSION, prevSeen) > 0) {
            state.lastSeenVersion = SCRIPT_VERSION;
            dirty = true;
        }
        if (dirty) saveState(state);
        const changelog = Array.isArray(data.changelog)
            ? data.changelog.map((x) => String(x || "").trim()).filter(Boolean)
            : (typeof data.changelog === "string" && data.changelog.trim() ? [data.changelog.trim()] : []);
        return {
            ok: true,
            currentVersion: SCRIPT_VERSION,
            platform: PLATFORM_ID,
            hasUpdate,
            version: latestVer || notifyVer,
            notifyVersion: notifyVer,
            configRequired,
            proxypinReimport: Boolean(PLATFORM_ID === "proxypin" && configRequired),
            summary: String(data.summary || "").trim(),
            changelog,
            url: String(data.url || "https://github.com/Naptila/netease-android").trim(),
            mirrorUrl: PLATFORM_ID === "proxypin"
                ? String(data.proxypinMirrorUrl || "https://dl.naptila.cc/netease/proxypin/netease-ios-all-channels.json").trim()
                : "",
        };
    }


    // ── Universal MPay QR Login + Multi-Game Auto-Bridge ─────

    function shortMpayGameId(raw) {
        const s = String(raw || "");
        const idx = s.lastIndexOf("-");
        return idx >= 0 ? s.slice(idx + 1) : s;
    }

    function getUrlQueryParam(url, key) {
        const qIdx = String(url || "").indexOf("?");
        if (qIdx === -1) return "";
        const q = parseQuery(String(url).slice(qIdx + 1));
        return q[key] !== undefined ? String(q[key]) : "";
    }

    function replaceUrlQueryParam(url, key, value) {
        const s = String(url || "");
        const qIdx = s.indexOf("?");
        if (qIdx === -1) return s + "?" + quoteStrict(key) + "=" + quoteStrict(value);
        const base = s.slice(0, qIdx);
        const parts = s.slice(qIdx + 1).split("&");
        let replaced = false;
        for (let i = 0; i < parts.length; i++) {
            const eq = parts[i].indexOf("=");
            const k = eq >= 0 ? parts[i].slice(0, eq) : parts[i];
            if (k === key) {
                parts[i] = key + "=" + quoteStrict(value);
                replaced = true;
            }
        }
        if (!replaced) parts.push(key + "=" + quoteStrict(value));
        return base + "?" + parts.join("&");
    }

    function isQrBridgeReady(state, gameId) {
        const game = getGame(gameId);
        if (!state || !game) return false;
        const gs = getGameState(state, gameId);
        const m = gs.activeMode || "ios";
        return (
            m !== "official" &&
            m !== "ios" &&
            Boolean(getChannelCfg(gameId, m)) &&
            Boolean(getChannelCred(gs, m))
        );
    }

    function buildBridgeUserResp(state, gameId) {
        const gid = resolveGameId(gameId);
        const gs = state ? getGameState(state, gid) : makeEmptyGameState();
        const mode = gs.activeMode || "ios";
        const cred = getChannelCred(gs, mode);
        const modeMeta = MODES.find((x) => x.id === mode);
        const label = (cred && cred.nick) ? String(cred.nick) : (modeMeta ? modeMeta.name : "渠道服账号");
        const clientDataB64 = base64EncodeUtf8(JSON.stringify({ display_username: label }));
        return {
            user: {
                id: BRIDGE_UID,
                token: BRIDGE_TOKEN,
                login_type: 1,
                login_channel: "netease",
                account: "netease_channel_bridge",
                client_username: label,
                display_username: label,
                nickname: label,
                avatar: "",
                bind_user_id: "",
                client_data: clientDataB64,
                need_aas: 0,
                need_mask: 0,
                realname_status: 2,
                realname_verify_status: 2,
                verify_status: 0,
                mobile_bind_status: 0,
                related_login_status: 0,
                detect_is_new_user: false,
                is_new: false,
            },
            ext_info: {},
        };
    }

    function handleMpayLoginMethodsResponse(rawGameId) {
        const sid = shortMpayGameId(rawGameId);
        const game = getGame(sid);
        const state = loadState();
        const bridgeActive = Boolean(game) && isQrBridgeReady(state, sid);
        const statusCode = getResponseStatus($response);
        const rawBody = typeof $response.body === "string" ? $response.body : "";
        let diag = "http=" + statusCode + " game=" + (sid || "?");
        if (statusCode === 200 && rawBody) {
            try {
                const data = JSON.parse(rawBody);
                if (isPlainObject(data)) {
                    const entry = {
                        login_url: "",
                        name: bridgeActive ? "渠道服秒登(扫码)" : "扫码登录",
                        icon_url: "",
                        text_color: "",
                        hot: true,
                        type: 17,
                        icon_url_large: "",
                    };
                    if (!Array.isArray(data.entrance) || data.entrance.length === 0 || !Array.isArray(data.entrance[0])) {
                        data.entrance = [[entry]];
                    } else {
                        const group = data.entrance[0].filter((item) => !(isPlainObject(item) && Number(item.type) === 17));
                        if (bridgeActive) group.unshift(entry);
                        else group.push(entry);
                        data.entrance[0] = group;
                    }
                    if (!(game && game.disable_select_platform)) {
                        data.select_platform = true;
                        data.qrcode_select_platform = true;
                        if (isPlainObject(data.config)) {
                            for (const k of Object.keys(data.config)) {
                                if (isPlainObject(data.config[k])) data.config[k].select_platforms = [1, 2, 8];
                            }
                        }
                    }
                    diag += " bridge=" + bridgeActive;
                    log("mpay login_methods", diag);
                    return doneOnce({ body: JSON.stringify(data) });
                }
            } catch (e) {
                diag += " err=" + String(e && e.message ? e.message : e);
            }
        }
        log("mpay login_methods", diag);
        return doneOnce({});
    }

    function handleMpayConfigResponse(rawGameId) {
        const sid = shortMpayGameId(rawGameId);
        const qrRemember = Boolean(loadState().qrRemember);
        const statusCode = getResponseStatus($response);
        const rawBody = typeof $response.body === "string" ? $response.body : "";
        let diag = "http=" + statusCode + " game=" + (sid || "?");
        if (statusCode === 200 && rawBody) {
            try {
                const data = JSON.parse(rawBody);
                const cfg = data && data.game && data.game.config;
                if (isPlainObject(cfg)) {
                    cfg.qrcode_login_allow_third_party_channel = true;
                    if (qrRemember) cfg.web_token_persist = true;
                    const modules = cfg.modules;
                    if (isPlainObject(modules)) {
                        if (isPlainObject(modules.login)) {
                            modules.login.select_platform = true;
                            modules.login.qrcode_select_platform = true;
                        }
                        const qr = isPlainObject(modules["login.qrcode"])
                            ? modules["login.qrcode"]
                            : isPlainObject(modules.login && modules.login.qrcode)
                                ? modules.login.qrcode
                                : null;
                        if (qr) {
                            qr.enabled = true;
                            qr.allow_mobile = 1;
                            qr.allow_third_party_channel = true;
                            qr.allow_scan_mobile_qrcode = true;
                            qr.only_allow_ios_scan = false;
                            if (qrRemember) {
                                qr.web_token_persist = 1;
                                qr.web_token_persist_3party = 1;
                            }
                        }
                    }
                    diag += " patched=ok" + (qrRemember ? " qrRem=1" : "");
                    log("mpay config", diag);
                    return doneOnce({ body: JSON.stringify(data) });
                }
            } catch (e) {
                diag += " err=" + String(e && e.message ? e.message : e);
            }
        }
        log("mpay config", diag);
        return doneOnce({});
    }

    function handleMpayCreateLoginRequest() {
        const url = String($request.url || "");
        const rawGameId = getUrlQueryParam(url, "jf_game_id") || getUrlQueryParam(url, "game_id");
        const sid = shortMpayGameId(rawGameId);
        const game = getGame(sid);
        const overrides = (game && isPlainObject(game.qr_code_params)) ? game.qr_code_params : { cv: MPAY_QR_CV };
        let newUrl = url;
        for (const k of Object.keys(overrides)) {
            newUrl = replaceUrlQueryParam(newUrl, k, overrides[k]);
        }
        if (newUrl !== url) {
            return doneOnce({ url: newUrl });
        }
        return doneOnce({});
    }

    function handleMpayCreateLoginResponse() {
        const url = String($request.url || "");
        const rawGameId = getUrlQueryParam(url, "jf_game_id") || getUrlQueryParam(url, "game_id");
        const sid = shortMpayGameId(rawGameId);
        const statusCode = getResponseStatus($response);
        const rawBody = typeof $response.body === "string" ? $response.body : "";
        let diag = "http=" + statusCode + " game=" + (sid || "?") + " cv=" + MPAY_QR_CV;

        const state = loadState();
        if (statusCode === 200 && rawBody) {
            try {
                const obj = JSON.parse(rawBody);
                if (isPlainObject(obj) && typeof obj.uuid === "string" && obj.uuid) {
                    if (getGame(sid) && isQrBridgeReady(state, sid)) {
                        const gs = getGameState(state, sid);
                        state.pendingBridgeQr = {
                            uuid: obj.uuid,
                            gameId: sid,
                            mode: gs.activeMode,
                            createdAt: Date.now(),
                        };
                        saveState(state);
                        obj.query_interval = 1;
                        obj.scanner_guide_text = "正在自动注入安卓渠道服 (" + gs.activeMode + ")，无需扫码...";
                        diag += " autoBridge=armed(" + sid + ":" + gs.activeMode + ")";
                        log("mpay create_login", diag);
                        return doneOnce({ body: JSON.stringify(obj) });
                    } else if (state.pendingBridgeQr) {
                        state.pendingBridgeQr = null;
                        saveState(state);
                    }
                }
            } catch (_) {}
        }
        log("mpay create_login", diag);
        return doneOnce({});
    }

    function handleMpayQrQueryResponse() {
        const url = String($request.url || "");
        const uuid = getUrlQueryParam(url, "uuid");
        const state = loadState();
        const pb = state.pendingBridgeQr;
        const pbGameId = isPlainObject(pb) ? String(pb.gameId || "") : "";
        const isArmed =
            Boolean(uuid) &&
            isPlainObject(pb) &&
            pb.uuid === uuid &&
            Boolean(pbGameId) &&
            Date.now() - Number(pb.createdAt || 0) < 120000 &&
            isQrBridgeReady(state, pbGameId);

        const statusCode = getResponseStatus($response);
        const rawBody = typeof $response.body === "string" ? $response.body : "";
        if (!isArmed || statusCode !== 200 || !rawBody) {
            return doneOnce({});
        }

        try {
            const obj = JSON.parse(rawBody);
            if (isPlainObject(obj)) {
                const origKeys = Object.keys(obj).join(",");
                delete obj.code;
                delete obj.reason;
                const qrObj = isPlainObject(obj.qrcode) ? obj.qrcode : {};
                qrObj.status = 2;
                qrObj.uuid = uuid;
                qrObj.valid = 1;
                obj.qrcode = qrObj;
                obj.login_info = {
                    login_channel: "netease",
                    code: BRIDGE_CODE_PREFIX + uuid,
                };
                state.pendingBridgeQr = Object.assign({}, pb, { confirmedAt: Date.now() });
                saveState(state);
                log("mpay qr_query", "autoBridge=confirmed game=" + pbGameId + " origKeys=" + origKeys);
                return doneOnce({ body: JSON.stringify(obj) });
            }
        } catch (e) {
            log("mpay qr_query err", String(e && e.message ? e.message : e));
        }
        return doneOnce({});
    }

    function handleMpayExchangeTokenRequest() {
        // Defer auto-bridge substitution to http-response so Shadowrocket uses
        // the proven `script http response sends data to client` path on keep-alive streams.
        return doneOnce({});
    }

    function handleMpayExchangeTokenResponse() {
        const url = String($request.url || "");
        const bodyStr = typeof $request.body === "string" ? $request.body : "";
        const bodyQ = bodyStr ? parseQuery(bodyStr) : {};
        const reqGameId = shortMpayGameId(
            getUrlQueryParam(url, "jf_game_id") ||
            getUrlQueryParam(url, "game_id") ||
            bodyQ.jf_game_id ||
            bodyQ.game_id ||
            ""
        );
        const statusCode = getResponseStatus($response);
        const rawBody = typeof $response.body === "string" ? $response.body : "";
        const respHdrs = ($response && $response.headers) || {};

        const state = loadState();
        const pb = state.pendingBridgeQr;
        const pbGameId = isPlainObject(pb) ? String(pb.gameId || "") : "";
        const bridgeGameId = (reqGameId && getGame(reqGameId)) ? reqGameId : pbGameId;
        const hasPlainBridge = url.indexOf(BRIDGE_CODE_PREFIX) !== -1 || bodyStr.indexOf(BRIDGE_CODE_PREFIX) !== -1;
        const hasArmedBridge =
            isPlainObject(pb) &&
            Number(pb.confirmedAt || 0) > 0 &&
            Date.now() - Number(pb.confirmedAt) < 15000 &&
            Boolean(bridgeGameId) &&
            (!reqGameId || !pbGameId || reqGameId === pbGameId) &&
            isQrBridgeReady(state, bridgeGameId);

        if ((hasPlainBridge || hasArmedBridge) && bridgeGameId && isQrBridgeReady(state, bridgeGameId)) {
            const gs = getGameState(state, bridgeGameId);
            state.pendingBridgeQr = null;
            saveState(state);
            const resp = buildBridgeUserResp(state, bridgeGameId);
            const outBody = JSON.stringify(resp);
            const outHeaders = Object.assign({}, respHdrs);
            for (const k of Object.keys(outHeaders)) {
                const lk = k.toLowerCase();
                if (HOP_HEADER_RE.test(k) || lk === "x-uni-encryption") delete outHeaders[k];
            }
            outHeaders["Content-Type"] = "application/json; charset=utf-8";
            outHeaders["Cache-Control"] = "no-store";
            outHeaders["Content-Length"] = String(utf8ToBytes(outBody).length);
            const origEnc = getHeader(respHdrs, "x-uni-encryption") || "none";
            log(
                "mpay exchange_token",
                "autoBridge=virtual_user_resp game=" + bridgeGameId + " mode=" + gs.activeMode +
                " via=" + (hasPlainBridge ? "plain" : "armed") +
                " origHttp=" + statusCode + " origEnc=" + origEnc
            );
            return doneOnce({
                status: 200,
                headers: outHeaders,
                body: outBody,
            });
        }

        let diag = "passthrough http=" + statusCode + (reqGameId ? " game=" + reqGameId : "");
        let modifiedBody = null;
        if (statusCode === 200 && rawBody) {
            try {
                const obj = JSON.parse(rawBody);
                const u = isPlainObject(obj && obj.user) ? obj.user : null;
                const ch = u ? String(u.login_channel || "") : "";
                const reqGs = reqGameId && getGame(reqGameId) ? getGameState(state, reqGameId) : null;
                const allowQrCapture = !reqGs || reqGs.activeMode !== "ios" || Boolean(state.qrRemember);
                if (ch) {
                    diag += " ch=" + ch;
                    state.lastQrChannel = { gameId: reqGameId || "", channel: ch, createdAt: Date.now() };
                    if (ch === "netease") state.lastQrSauth = null;
                    saveState(state);
                }
                let qrDisplayLabel = "";
                if (ch && ch !== "netease" && allowQrCapture) {
                    const pcExt = isPlainObject(u.pc_ext_info) ? u.pc_ext_info : {};
                    const topExt = isPlainObject(obj.ext_info) ? obj.ext_info : {};
                    let rawExtra = pcExt.extra_unisdk_data || topExt.extra_unisdk_data || "";
                    if (typeof rawExtra === "string" && rawExtra) {
                        try { rawExtra = JSON.parse(rawExtra); } catch (_) {}
                    }
                    let sauthObj = null;
                    let fmt = "none";
                    if (isPlainObject(rawExtra) && rawExtra.SAUTH_JSON !== undefined && rawExtra.SAUTH_JSON !== null) {
                        const dec = decodeSauthJsonFlexible(rawExtra.SAUTH_JSON);
                        sauthObj = dec.obj;
                        fmt = dec.fmt;
                    }
                    if (sauthObj) {
                        const effGid =
                            (reqGameId && getGame(reqGameId) ? reqGameId : "") ||
                            shortMpayGameId(sauthObj.gameid || topExt.src_jf_game_id || topExt.from_game_id || topExt.src_game_id || "");
                        const targetGs = effGid && getGame(effGid) ? getGameState(state, effGid) : reqGs;
                        const savedUid = String(sauthObj.sdkuid || u.id || "");
                        const chNameMap = {
                            nearme_vivo: "VIVO", oppo: "OPPO", huawei: "华为", honor_sdk: "荣耀",
                            harmony: "鸿蒙", xiaomi_app: "小米", bilibili_sdk: "B站", uc_platform: "九游",
                            "4399com": "4399", myapp: "应用宝", kuaishou_new: "快手", "233leyuan": "233乐园",
                            "360_assistant": "360", flyme: "魅族", lenovo_open: "联想", baidu: "百度",
                            coolpad_sdk: "酷派", gionee: "金立", nubia: "努比亚", nubia_2: "努比亚",
                            blackshark_sdk: "黑鲨", douyin: "抖音", toutiao_sdk: "头条", sogou: "搜狗",
                            guopan: "果盘", appchina: "应用汇", dangle: "当乐", "52tt": "TT语音",
                        };
                        const uidTail = savedUid.length >= 4 ? ("(" + savedUid.slice(-4) + ")") : "";
                        qrDisplayLabel = (chNameMap[ch] || ch) + "扫码" + uidTail;
                        const qrExt = isPlainObject(obj.ext_info) ? Object.assign({}, obj.ext_info, { is_remember: true }) : { is_remember: true };
                        const qrUser = Object.assign({
                            login_type: 17,
                            account: ch + "_" + savedUid,
                            client_username: qrDisplayLabel,
                            display_username: qrDisplayLabel,
                            nickname: qrDisplayLabel,
                            avatar: "",
                            bind_user_id: "",
                            need_aas: 0,
                            need_mask: 0,
                            realname_status: 2,
                            realname_verify_status: 2,
                            verify_status: 0,
                            mobile_bind_status: 0,
                            related_login_status: 0,
                            detect_is_new_user: false,
                            is_new: false,
                        }, u);
                        if (!qrUser.login_type) qrUser.login_type = 17;
                        const rec = {
                            gameId: effGid || reqGameId || "",
                            channel: ch,
                            uid: savedUid,
                            sauth: sauthObj,
                            qrUser,
                            qrExtInfo: qrExt,
                            createdAt: Date.now(),
                        };
                        state.lastQrSauth = rec;
                        if (targetGs && Boolean(state.qrRemember) && savedUid) {
                            if (!isPlainObject(targetGs.savedQrUsers)) targetGs.savedQrUsers = {};
                            targetGs.savedQrUsers[savedUid] = rec;
                            const uids = Object.keys(targetGs.savedQrUsers);
                            if (uids.length > 10) {
                                uids.sort((a, b) => Number((targetGs.savedQrUsers[a] && targetGs.savedQrUsers[a].createdAt) || 0) - Number((targetGs.savedQrUsers[b] && targetGs.savedQrUsers[b].createdAt) || 0));
                                while (uids.length > 10) delete targetGs.savedQrUsers[uids.shift()];
                            }
                            targetGs.savedQrSauth = rec;
                        }
                        saveState(state);
                        diag += " capturedSauth(" + fmt + ",ver=" + String(sauthObj.sdk_version || "") + ",sLen=" + String(sauthObj.sessionid || "").length + ")";
                    } else {
                        const extraKeys = isPlainObject(rawExtra) ? Object.keys(rawExtra).join(",") : typeof rawExtra;
                        diag += " noSauth(fmt=" + fmt + ",extKeys=" + extraKeys + ")";
                    }
                }
                if (u && Boolean(state.qrRemember)) {
                    if (!isPlainObject(obj.ext_info)) obj.ext_info = {};
                    obj.ext_info.is_remember = true;
                    if (isPlainObject(u.pc_ext_info)) {
                        u.pc_ext_info.is_remember = true;
                    }
                    if (ch && ch !== "netease") {
                        if (!u.login_type) u.login_type = 17;
                        if (qrDisplayLabel) {
                            if (!u.display_username) u.display_username = qrDisplayLabel;
                            if (!u.client_username) u.client_username = qrDisplayLabel;
                            if (!u.nickname) u.nickname = qrDisplayLabel;
                        }
                    }
                    modifiedBody = JSON.stringify(obj);
                    diag += " qrRem=1";
                }
            } catch (e) {
                diag += " parseErr=" + String(e && e.message ? e.message : e);
            }
        }
        log("mpay exchange_token", diag);
        if (modifiedBody !== null) return doneOnce({ body: modifiedBody });
        return doneOnce({});
    }

    function findSavedQrUser(gs, uid) {
        if (!isPlainObject(gs) || !uid) return null;
        const key = String(uid);
        if (isPlainObject(gs.savedQrUsers) && isPlainObject(gs.savedQrUsers[key]) && isPlainObject(gs.savedQrUsers[key].sauth)) {
            return gs.savedQrUsers[key];
        }
        if (isPlainObject(gs.savedQrSauth) && isPlainObject(gs.savedQrSauth.sauth) && String(gs.savedQrSauth.uid || "") === key) {
            return gs.savedQrSauth;
        }
        return null;
    }

    function parseJwtExp(tok) {
        if (typeof tok !== "string") return 0;
        const parts = tok.split(".");
        if (parts.length !== 3) return 0;
        try {
            let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
            while (b64.length % 4) b64 += "=";
            const obj = JSON.parse(base64DecodeUtf8(b64));
            return Number(obj && obj.exp) || 0;
        } catch (_) {
            return 0;
        }
    }

    async function refreshNeteaseQrAccessToken(gameProfile, sauthUrl, pathGameId, refreshToken) {
        if (!gameProfile || !gameProfile.sign_key || !refreshToken) return { ok: false, token: "", rejected: false };
        const m = /^(https:\/\/[^/]+)(\/[^/]+\/sdk)\/uni_sauth/.exec(String(sauthUrl || ""));
        if (!m) return { ok: false, token: "", rejected: false };
        const refreshPath = m[2] + "/iam/oauth2/refresh";
        const refreshUrl = m[1] + refreshPath;
        const body = JSON.stringify({ refresh_token: String(refreshToken) });
        const ts = String(Math.floor(Date.now() / 1000));
        const nonce = randomHex(32).toUpperCase();
        const sign = hmacSha256Hex(gameProfile.sign_key, "POST" + refreshPath + body + "\n" + ts + "\n" + nonce);
        const resp = await fetchDirect(refreshUrl, "POST", {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Gas-Timestamp": ts,
            "X-Gas-Nonce": nonce,
            "X-Client-Sign": sign,
            "X-Common-SDK": "ios=2.9.3",
            "X-Netease-Bypass": "1",
        }, body);
        let d = {};
        try { d = JSON.parse(resp.body || "{}"); } catch (_) {}
        const tok =
            (typeof d.access_token === "string" && d.access_token) ||
            (isPlainObject(d.data) && typeof d.data.access_token === "string" && d.data.access_token) ||
            (isPlainObject(d.oauth2) && typeof d.oauth2.access_token === "string" && d.oauth2.access_token) ||
            "";
        const httpCode = Number(resp.statusCode || 0);
        const apiCode = Number(d && d.code);
        log("mpay oauth2_refresh", "game=" + pathGameId + " http=" + httpCode + " code=" + String(d.code) + " hasTok=" + Boolean(tok));
        if (httpCode === 200 && apiCode === 200 && tok) {
            return { ok: true, token: tok, rejected: false };
        }
        const rejected = httpCode === 401 || httpCode === 403 || apiCode === 400 || apiCode === 401 || apiCode === 403;
        return { ok: false, token: "", rejected };
    }

    function syncSavedQrOauth2(g, pathGameId, uid, loginObj) {
        const oauth2 = isPlainObject(loginObj) && isPlainObject(loginObj.oauth2) ? loginObj.oauth2 : null;
        if (!uid || !oauth2) return false;
        const rec = findSavedQrUser(g, uid);
        if (!rec) return false;
        let changed = false;
        const rt = typeof oauth2.refresh_token === "string" ? oauth2.refresh_token : "";
        if (rt && rt !== rec.refreshToken) {
            rec.refreshToken = rt;
            rec.refreshUpdatedAt = Date.now();
            changed = true;
        }
        const at = typeof oauth2.access_token === "string" ? oauth2.access_token : "";
        const newAtExp = parseJwtExp(at);
        if (at && newAtExp > 0) {
            const curAtExp = parseJwtExp(isPlainObject(rec.sauth) ? rec.sauth.access_token : "");
            if (!curAtExp || newAtExp > curAtExp) {
                rec.sauth = Object.assign({}, isPlainObject(rec.sauth) ? rec.sauth : {}, { access_token: at });
                rec.refreshedAt = Date.now();
                changed = true;
            }
        }
        if (changed) {
            if (isPlainObject(g.savedQrSauth) && String(g.savedQrSauth.uid || "") === String(uid)) {
                g.savedQrSauth = rec;
            }
            log("mpay saved_qr_oauth2", "game=" + pathGameId + " uid=" + uid + " rt=" + Boolean(rt) + " atJwt=" + Boolean(newAtExp > 0));
        }
        return changed;
    }

    async function replaySavedQrUniSauth(gameProfile, rp, newTok) {
        if (!gameProfile || !gameProfile.sign_key || !isPlainObject(rp) || !isPlainObject(rp.rewritten) || !newTok) {
            return null;
        }
        const rObj = Object.assign({}, rp.rewritten, { access_token: newTok });
        const rRaw = JSON.stringify(rObj);
        const rBody = rp.escapeSlash ? rRaw.replace(/\//g, "\\/") : rRaw;
        const rHeaders = {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Netease-Bypass": "1",
        };
        if (rp.commonSdk) rHeaders["X-Common-SDK"] = rp.commonSdk;
        if (rp.userAgent) rHeaders["User-Agent"] = rp.userAgent;
        let rGas = "";
        if (rp.hasGas) {
            const rTs = String(Math.floor(Date.now() / 1000));
            const rNonce = randomHex(32).toUpperCase();
            rHeaders["X-Gas-Timestamp"] = rTs;
            rHeaders["X-Gas-Nonce"] = rNonce;
            rGas = "\n" + rTs + "\n" + rNonce;
        }
        rHeaders[rp.signKeyName || "X-Client-Sign"] = hmacSha256Hex(gameProfile.sign_key, rp.signPrefix + rBody + rGas);
        return await fetchDirect(rp.url, "POST", rHeaders, rBody);
    }

    function handleMpayGameUserRequest(rawGameId, uid, subPath) {
        const sid = shortMpayGameId(rawGameId);
        const game = getGame(sid);
        if (!game || !uid) return doneOnce({});
        const state = loadState();
        if (!state.qrRemember) return doneOnce({});
        const gs = getGameState(state, sid);
        const saved = findSavedQrUser(gs, uid);
        if (!saved || !isPlainObject(saved.qrUser)) return doneOnce({});
        if (gs.activeMode !== "official" || isQrBridgeReady(state, sid)) return doneOnce({});
        const sub = String(subPath || "").toLowerCase();
        log("mpay game_user_persist", "game=" + sid + " ch=" + String(saved.channel || "") + " uid=" + uid + (sub ? " sub=" + sub : ""));
        if (sub === "logout") return jsonReply(200, { code: 0 });
        if (sub === "user_center") return jsonReply(200, { code: 0, user: saved.qrUser, entry_list: [], buttons: [] });
        return jsonReply(200, {
            user: saved.qrUser,
            ext_info: isPlainObject(saved.qrExtInfo) ? saved.qrExtInfo : { is_remember: true },
        });
    }

    function handleMpayUsersApiRequest(path, qs) {
        const bodyStr = typeof $request.body === "string" ? $request.body : "";
        const hitsBridge =
            path.indexOf(BRIDGE_UID) !== -1 ||
            (qs && qs.indexOf(BRIDGE_UID) !== -1) ||
            bodyStr.indexOf(BRIDGE_UID) !== -1 ||
            bodyStr.indexOf(BRIDGE_TOKEN) !== -1;

        if (hitsBridge) {
            const state = loadState();
            const reqGameId = shortMpayGameId(getUrlQueryParam($request.url, "jf_game_id") || getUrlQueryParam($request.url, "game_id"));
            const bridgeGid =
                (reqGameId && getGame(reqGameId))
                    ? reqGameId
                    : ((isPlainObject(state.pendingBridgeQr) && state.pendingBridgeQr.gameId) || state.panelGame || DEFAULT_GAME_ID);
            log("mpay bridge_followup", ($request.method || "GET") + " " + path + " game=" + bridgeGid);
            if (/realname|aas|anti/i.test(path)) {
                return jsonReply(200, {
                    code: 0,
                    status: 2,
                    realname_status: 2,
                    need_aas: 0,
                    verify_status: 0,
                    user: buildBridgeUserResp(state, bridgeGid).user,
                });
            }
            return jsonReply(200, buildBridgeUserResp(state, bridgeGid));
        }

        return doneOnce({});
    }

    // ── Unified uni_sauth Handlers (Two-Stage Request + Response) ──

    function updateContentLength(headers, bodyText) {
        const contentLenKey = findHeaderKey(headers, "Content-Length");
        if (contentLenKey) {
            headers[contentLenKey] = String(utf8ToBytes(bodyText).length);
        }
    }

    function buildSimulatorSauthStr(seedObj, loginCh, appCh, username, strictValues, uid) {
        const orderedKeys = [
            "gameid", "login_channel", "app_channel", "platform", "username",
            "udid", "sessionid", "sdk_version", "ip", "aim_info",
            "deviceid", "get_access_token", "client_login_sn",
            "source_app_channel", "source_platform",
            "version", "pay_channel", "uid", "sdkuid", "full_uid", "session", "device_id",
        ];
        const skipKeys = {
            sdk_udid: 1, channel_gameid: 1, sdk_ext_info: 1,
            hostid: 1, sdklog: 1, is_unisdk_guest: 1,
        };
        const m = {};
        for (const k of Object.keys(seedObj || {})) {
            if (!skipKeys[k] && seedObj[k] !== undefined && seedObj[k] !== null) {
                m[k] = seedObj[k];
            }
        }
        const finalUid = String(uid || m.sdkuid || "");
        if (username) {
            m.username = username;
            m.full_uid = username;
        }
        if (loginCh) m.login_channel = loginCh;
        if (appCh) {
            m.app_channel = appCh;
            m.pay_channel = appCh;
            if (!m.source_app_channel) m.source_app_channel = appCh;
        }
        if (!m.source_platform && m.platform) m.source_platform = m.platform;
        if (m.sdk_version) m.version = m.sdk_version;
        if (finalUid) {
            m.uid = finalUid;
            m.sdkuid = finalUid;
        }
        if (m.sessionid !== undefined && m.sessionid !== null) m.session = m.sessionid;
        if (m.deviceid !== undefined && m.deviceid !== null) m.device_id = m.deviceid;

        const parts = [];
        const seen = {};
        const encodeVal = (k, v) => {
            const s = quoteStrict(v);
            return (k === "username" || k === "full_uid") ? s.replace(/%40/g, "@") : s;
        };
        for (const k of orderedKeys) {
            if (Object.prototype.hasOwnProperty.call(m, k)) {
                parts.push(k + "=" + encodeVal(k, m[k]));
                seen[k] = 1;
            }
        }
        for (const k of Object.keys(m)) {
            if (!seen[k]) parts.push(k + "=" + encodeVal(k, m[k]));
        }
        return parts.join("&");
    }

    async function handleUniSauthRequest(match) {
        const pathGameId = match[2] || "";
        const planKey = SAUTH_PLAN_PREFIX + pathGameId;
        const headers = Object.assign({}, $request.headers || {});
        const passthrough = (reason) => {
            clearTransientSlot(planKey);
            log("uni_sauth passthrough", reason);
            return doneOnce({});
        };

        const method = String($request.method || "").toUpperCase();
        if (method !== "POST" || typeof $request.body !== "string" || !$request.body) {
            return passthrough("not_post");
        }
        let payload;
        try { payload = JSON.parse($request.body); } catch (_) { return passthrough("not_json"); }
        const gameProfile = getGame(pathGameId);
        if (!isPlainObject(payload) || !gameProfile || payload.gameid !== pathGameId) {
            return passthrough("gameid_unconfigured(" + pathGameId + ")");
        }

        const signKeyName = findHeaderKey(headers, "X-Client-Sign");
        const timeKeyName = findHeaderKey(headers, "X-Gas-Timestamp");
        const nonceKeyName = findHeaderKey(headers, "X-Gas-Nonce");
        const origSign = signKeyName ? String(headers[signKeyName]) : "";
        const ts = timeKeyName ? String(headers[timeKeyName]) : "";
        const nonce = nonceKeyName ? String(headers[nonceKeyName]) : "";
        const gasSuffix = ts && nonce ? "\n" + ts + "\n" + nonce : "";
        const signPrefix = method + match[1] + (match[3] || "");

        if (!signKeyName || !HEX_SHA256_RE.test(origSign) ||
            hmacSha256Hex(gameProfile.sign_key, signPrefix + $request.body + gasSuffix) !== origSign.toLowerCase()) {
            return passthrough("sign_check_failed");
        }

        const state = loadState();
        const gs = getGameState(state, pathGameId);
        const mode = gs.activeMode || "ios";
        const recentQrCh =
            isPlainObject(state.lastQrChannel) &&
            (!state.lastQrChannel.gameId || state.lastQrChannel.gameId === pathGameId) &&
            Date.now() - Number(state.lastQrChannel.createdAt || 0) < 30000
                ? String(state.lastQrChannel.channel || "")
                : "";
        const recentQrSauth =
            isPlainObject(state.lastQrSauth) &&
            isPlainObject(state.lastQrSauth.sauth) &&
            (!state.lastQrSauth.gameId || state.lastQrSauth.gameId === pathGameId) &&
            Date.now() - Number(state.lastQrSauth.createdAt || 0) < 30000
                ? state.lastQrSauth
                : null;
        const savedQrCand = Boolean(state.qrRemember) ? findSavedQrUser(gs, payload.sdkuid || "") : null;
        const savedQrSauth =
            savedQrCand &&
            (!payload.login_channel || payload.login_channel === "netease" || payload.login_channel === savedQrCand.channel)
                ? savedQrCand
                : null;
        const activeQrSauth = recentQrSauth || savedQrSauth;
        const recentNeteaseQr = recentQrCh === "netease";
        const useSimBridge = Boolean(gameProfile.use_simulator_bridge);
        const staleSimulator = useSimBridge && payload.login_channel === "netease_simulator";
        let staleChannelFixed = false;
        if ((mode === "official" || mode === "ios") && ((recentNeteaseQr && payload.login_channel !== "netease") || staleSimulator)) {
            // Clear stale in-memory 3rd-party / simulator login_channel left over from an earlier session
            payload = Object.assign({}, payload, {
                login_channel: "netease",
                app_channel: "app_store",
                source_app_channel: "app_store",
            });
            staleChannelFixed = true;
            log("uni_sauth fix_stale_channel", "restored netease (" + pathGameId + ")");
        }
        const isScannedThirdParty =
            mode === "official" &&
            (Boolean(activeQrSauth) ||
                (payload.platform === "ios" && Boolean(payload.login_channel) && payload.login_channel !== "netease"));

        // Mode: 网易官服iOS (keep native iOS, do not rewrite to Android)
        if (mode === "ios") {
            if (recentQrSauth) {
                state.lastQrSauth = null;
                saveState(state);
            }
            const needIosReset = Boolean(gameProfile.inject_platform_prop || useSimBridge);
            if (needIosReset) {
                writeTransientSlot(planKey, {
                    ts: Date.now(),
                    kind: "ios_reset",
                    gameId: pathGameId,
                    useSimulatorBridge: useSimBridge,
                });
            } else {
                clearTransientSlot(planKey);
            }
            if (staleChannelFixed) {
                const fixedBody = JSON.stringify(payload);
                headers[signKeyName] = hmacSha256Hex(gameProfile.sign_key, signPrefix + fixedBody + gasSuffix);
                updateContentLength(headers, fixedBody);
                return doneOnce({ headers, body: fixedBody });
            }
            if (needIosReset) {
                log("uni_sauth ios_reset_plan", pathGameId);
                return doneOnce({});
            }
            return passthrough("ios_native(" + pathGameId + ":" + payload.platform + "/" + payload.login_channel + ")");
        }

        // Mode: Official Android (pure platform ios -> ad for netease)
        if (mode === "official" && !isScannedThirdParty) {
            if (payload.platform !== "ios" || payload.login_channel !== "netease") {
                return passthrough("official_skip(" + pathGameId + ":" + payload.platform + "/" + payload.login_channel + ")");
            }
            const rewritten = useSimBridge
                ? Object.assign({}, payload, {
                    platform: "ad",
                    app_channel: "netease",
                    source_app_channel: "netease",
                    source_platform: "ad",
                    sdk_version: "5.21.0",
                })
                : Object.assign({}, payload, { platform: "ad" });
            if (useSimBridge) {
                delete rewritten.channel_gameid;
                if (typeof rewritten.sdk_ext_info === "string" && rewritten.sdk_ext_info) {
                    try {
                        const ext = JSON.parse(rewritten.sdk_ext_info);
                        if (isPlainObject(ext)) {
                            ext.app_channel = "netease";
                            ext.cp = "a";
                            ext.cv = "5.21.0";
                            rewritten.sdk_ext_info = JSON.stringify(ext);
                        }
                    } catch (_) {}
                }
            }
            const rewrittenBody = JSON.stringify(rewritten);
            const newSign = hmacSha256Hex(gameProfile.sign_key, signPrefix + rewrittenBody + gasSuffix);
            headers[signKeyName] = newSign;
            updateContentLength(headers, rewrittenBody);

            const seed = Object.assign({}, rewritten);
            delete seed.hostid;
            delete seed.sdklog;
            writeTransientSlot(planKey, {
                ts: Date.now(),
                kind: "official",
                gameId: pathGameId,
                uid: String(payload.sdkuid || ""),
                sessionToken: String(rewritten.sessionid || ""),
                seedObj: seed,
                seedJson: JSON.stringify(seed),
                injectPlatformProp: Boolean(gameProfile.inject_platform_prop),
                useSimulatorBridge: useSimBridge,
            });
            return doneOnce({ headers, body: rewrittenBody });
        }

        // Channel Modes (either panel-managed channel, OR normal QR scan of a 3rd-party Android channel in official mode)
        let session = null;
        let didPreRefresh = false;
        let preRefreshRejected = false;
        if (mode === "official" && isScannedThirdParty) {
            const sq = activeQrSauth ? Object.assign({}, activeQrSauth.sauth) : null;
            const ch = String((activeQrSauth && activeQrSauth.channel) || (sq && sq.login_channel) || payload.login_channel || "");
            if (recentQrSauth) {
                state.lastQrSauth = null;
                saveState(state);
            } else if (savedQrSauth && sq && savedQrSauth.refreshToken) {
                const nowSec = Math.floor(Date.now() / 1000);
                const tokExp = parseJwtExp(sq.access_token);
                const refExp = parseJwtExp(savedQrSauth.refreshToken);
                if ((!refExp || nowSec < refExp - 60) && (!tokExp || nowSec >= tokExp - 43200)) {
                    try {
                        const refRes = await refreshNeteaseQrAccessToken(gameProfile, $request.url, pathGameId, savedQrSauth.refreshToken);
                        if (refRes.ok && refRes.token) {
                            sq.access_token = refRes.token;
                            savedQrSauth.sauth = Object.assign({}, savedQrSauth.sauth, { access_token: refRes.token });
                            savedQrSauth.refreshedAt = Date.now();
                            didPreRefresh = true;
                            saveState(state);
                        } else if (refRes.rejected) {
                            preRefreshRejected = true;
                        }
                    } catch (err) {
                        log("mpay oauth2_refresh_err", formatErr(err));
                    }
                }
            }
            const extraReq = {};
            const extraSeed = {};
            const skipSauthKeys = {
                gameid: 1, platform: 1, login_channel: 1, app_channel: 1,
                source_app_channel: 1, source_platform: 1, sdkuid: 1, sessionid: 1,
                sdk_version: 1, udid: 1, sdk_udid: 1, deviceid: 1, ip: 1,
                hostid: 1, sdklog: 1, client_login_sn: 1, aim_info: 1,
                sdk_ext_info: 1, channel_gameid: 1, username: 1,
            };
            if (sq) {
                for (const ek of Object.keys(sq)) {
                    if (skipSauthKeys[ek]) continue;
                    if (sq[ek] !== undefined && sq[ek] !== null) {
                        extraReq[ek] = sq[ek];
                        if (ek !== "is_unisdk_guest") extraSeed[ek] = sq[ek];
                    }
                }
            }
            const chCfg = getChannelCfg(pathGameId, ch);
            let uid = String((sq && sq.sdkuid) || payload.sdkuid || "");
            let sess = String((sq && sq.sessionid) || payload.sessionid || "");
            let ver = String((sq && sq.sdk_version) || (chCfg && chCfg.sdk_version) || payload.sdk_version || "");
            let diag = sq ? "qr_sauth_json" : "qr_scan_passthrough_ad";
            // Fallback: if no SAUTH_JSON captured and sessionid looks like base64-wrapped token, try decoding
            if (!sq && sess && sess.length >= 16) {
                try {
                    const dec = base64DecodeFlexibleUtf8(sess);
                    if (dec && /^[\x20-\x7e]+$/.test(dec)) {
                        sess = dec;
                        diag = "qr_scan_b64_unwrapped";
                    }
                } catch (_) {}
            }
            const loginCh = String((sq && sq.login_channel) || ch);
            const appCh = String((sq && sq.app_channel) || loginCh);
            session = {
                channel: loginCh,
                loginChannel: loginCh,
                appChannel: appCh,
                sdkVersion: ver,
                uid,
                session: sess,
                escapeSlash: loginCh !== "huawei" && loginCh !== "honor_sdk",
                strictUrlEncodeValues: loginCh === "huawei",
                extraReq,
                extraSeed,
                diag: diag + "(origSLen=" + String(payload.sessionid || "").length + ",useSLen=" + sess.length + ",ver=" + ver + ",appCh=" + appCh + ")",
            };
        } else {
            try {
                if (mode === "4399com") session = await prepare4399Session(state, pathGameId);
                else if (mode === "bilibili_sdk") session = await prepareBiliSession(state, pathGameId);
                else if (mode === "huawei") session = await prepareHuaweiSession(state, pathGameId);
                else if (mode === "honor_sdk") session = await prepareHonorSession(state, pathGameId);
                else if (mode === "nearme_vivo") session = await prepareVivoSession(state, pathGameId);
                else if (mode === "oppo") session = await prepareOppoSession(state, pathGameId);
                else if (mode === "myapp") session = await prepareMyAppSession(state, pathGameId);
                else if (mode === "myapp_qq") session = await prepareMyAppQqSession(state, pathGameId);
                else if (mode === "uc_platform") session = await prepareUcSession(state, pathGameId);
                else if (mode === "kuaishou_new") session = await prepareKuaishouSession(state, pathGameId);
                else if (mode === "m233") session = await prepareM233Session(state, pathGameId);
            } catch (err) {
                notify(gameProfile.name + " 渠道取票异常", mode, formatErr(err));
                return passthrough("channel_prepare_err");
            }
        }

        if (!session) {
            notify(gameProfile.name + " 未登录渠道账号", mode, "请先在 Safari 打开 " + PANEL_BASE + " 登录");
            return passthrough("no_cred_" + mode);
        }

        const loginCh = session.loginChannel || session.channel;
        const appCh = session.appChannel || session.channel;
        const rewritten = Object.assign({}, payload, {
            gameid: pathGameId,
            platform: "ad",
            login_channel: loginCh,
            app_channel: appCh,
            source_app_channel: appCh,
            source_platform: "ad",
            sdkuid: session.uid,
            sessionid: session.session,
            sdk_version: session.sdkVersion,
        }, session.extraReq || {});
        delete rewritten.channel_gameid;

        if (typeof rewritten.sdk_ext_info === "string" && rewritten.sdk_ext_info) {
            try {
                const ext = JSON.parse(rewritten.sdk_ext_info);
                if (isPlainObject(ext)) {
                    ext.app_channel = appCh;
                    ext.cp = "a";
                    rewritten.sdk_ext_info = JSON.stringify(ext);
                }
            } catch (_) {
                delete rewritten.sdk_ext_info;
            }
        }

        const rawJson = JSON.stringify(rewritten);
        const rewrittenBody = session.escapeSlash ? rawJson.replace(/\//g, "\\/") : rawJson;
        headers[signKeyName] = hmacSha256Hex(gameProfile.sign_key, signPrefix + rewrittenBody + gasSuffix);
        updateContentLength(headers, rewrittenBody);

        const seedObj = Object.assign({}, rewritten, {
            sdk_udid: String(rewritten.udid || ""),
        }, session.extraSeed || {});
        delete seedObj.hostid;
        delete seedObj.sdklog;

        const usedSavedQrUid = (!recentQrSauth && savedQrSauth) ? String(savedQrSauth.uid || "") : "";
        writeTransientSlot(planKey, {
            ts: Date.now(),
            kind: "channel",
            gameId: pathGameId,
            gameName: gameProfile.name,
            channel: session.channel,
            loginCh,
            appCh,
            uid: session.uid,
            sessionToken: session.session,
            strictUrlEncodeValues: Boolean(session.strictUrlEncodeValues),
            injectPlatformProp: Boolean(gameProfile.inject_platform_prop),
            useSimulatorBridge: useSimBridge,
            diag: session.diag,
            savedQrUid: usedSavedQrUid,
            qrRefreshUid: (Boolean(state.qrRemember) && activeQrSauth && activeQrSauth.uid) ? String(activeQrSauth.uid) : "",
            savedQrReplay: usedSavedQrUid ? {
                url: $request.url,
                signPrefix,
                signKeyName,
                hasGas: Boolean(gasSuffix),
                escapeSlash: Boolean(session.escapeSlash),
                didPreRefresh,
                preRefreshRejected,
                commonSdk: getHeader(headers, "X-Common-SDK") || "",
                userAgent: getHeader(headers, "User-Agent") || "",
                rewritten,
            } : null,
            seedObj,
        });

        return doneOnce({ headers, body: rewrittenBody });
    }

    async function handleUniSauthResponse(match) {
        const pathGameId = match[2] || "";
        const planKey = SAUTH_PLAN_PREFIX + pathGameId;
        const rawSlot = consumeTransientSlot(planKey);
        if (!rawSlot) return doneOnce({});

        let plan = null;
        try { plan = JSON.parse(rawSlot); } catch (_) { plan = null; }
        if (!isPlainObject(plan) || plan.gameId !== pathGameId || Math.abs(Date.now() - Number(plan.ts || 0)) > SAUTH_PLAN_TTL_MS) {
            return doneOnce({});
        }

        const origStatusCode = getResponseStatus($response);
        let statusCode = origStatusCode;
        const rawBody = typeof $response.body === "string" ? $response.body : "";
        let finalBody = rawBody;
        let replayed = false;

        if (plan.kind === "ios_reset") {
            try {
                const respObj = JSON.parse(rawBody);
                if (statusCode === 200 && isPlainObject(respObj) && (respObj.code === 200 || respObj.code === "200")) {
                    const loginObj = JSON.parse(base64DecodeUtf8(respObj.unisdk_login_json));
                    if (isPlainObject(loginObj)) {
                        let props = loginObj.props;
                        let asStr = false;
                        if (props === undefined || props === null) props = {};
                        else if (typeof props === "string") { asStr = true; props = JSON.parse(props); }
                        if (isPlainObject(props)) {
                            const resetProps = { PLATFORM: "ios" };
                            if (plan.useSimulatorBridge) {
                                resetProps.LOGIN_CHANNEL = "netease";
                                resetProps.APP_CHANNEL = "app_store";
                                resetProps.PAY_CHANNEL = "app_store";
                                resetProps.SOURCE_APP_CHANNEL = "app_store";
                                resetProps.SOURCE_PLATFORM = "ios";
                                if (typeof loginObj.sdkuid === "string" && loginObj.sdkuid) {
                                    resetProps.UID = loginObj.sdkuid;
                                    resetProps.UIN = loginObj.sdkuid;
                                }
                                if (typeof loginObj.username === "string" && loginObj.username) {
                                    resetProps.FULL_UID = loginObj.username;
                                    resetProps.FULL_UIN = loginObj.username;
                                }
                            }
                            for (const k of Object.keys(props)) {
                                if (Object.prototype.hasOwnProperty.call(resetProps, k.toUpperCase())) delete props[k];
                            }
                            Object.assign(props, resetProps);
                            loginObj.props = asStr ? JSON.stringify(props) : props;
                            respObj.unisdk_login_json = base64EncodeUtf8(JSON.stringify(loginObj));
                            finalBody = JSON.stringify(respObj);
                        }
                    }
                }
            } catch (_) {}
            log("uni_sauth ios_reset [" + pathGameId + "]", "http=" + statusCode);
            return finalBody !== rawBody ? doneOnce({ body: finalBody }) : doneOnce({});
        }

        if (plan.kind === "official") {
            try {
                const respObj = JSON.parse(rawBody);
                if (statusCode === 200 && isPlainObject(respObj) && (respObj.code === 200 || respObj.code === "200")) {
                    const loginObj = JSON.parse(base64DecodeUtf8(respObj.unisdk_login_json));
                    if (isPlainObject(loginObj) && loginObj.sdkuid === plan.uid) {
                        let props = loginObj.props;
                        let asStr = false;
                        if (props === undefined || props === null) props = {};
                        else if (typeof props === "string") { asStr = true; props = JSON.parse(props); }
                        if (isPlainObject(props)) {
                            const backfill = { SAUTH_JSON: plan.seedJson };
                            if (plan.injectPlatformProp || plan.useSimulatorBridge) {
                                backfill.PLATFORM = "ad";
                            }
                            if (plan.useSimulatorBridge) {
                                const seedObj = isPlainObject(plan.seedObj) ? plan.seedObj : JSON.parse(plan.seedJson || "{}");
                                const uname = (typeof loginObj.username === "string" && loginObj.username) ? loginObj.username : "";
                                const finalUid = String(loginObj.sdkuid || plan.uid || "");
                                if (uname) {
                                    backfill.FULL_UID = uname;
                                    backfill.FULL_UIN = uname;
                                }
                                backfill.SAUTH_STR = buildSimulatorSauthStr(seedObj, "netease", "netease", uname, false, finalUid);
                                backfill.LOGIN_CHANNEL = "netease_simulator";
                                backfill.APP_CHANNEL = "netease";
                                backfill.PAY_CHANNEL = "netease";
                                backfill.SOURCE_APP_CHANNEL = "netease";
                                backfill.SOURCE_PLATFORM = "ad";
                                backfill.UID = finalUid;
                                backfill.UIN = finalUid;
                                backfill.SESSION = String(plan.sessionToken || "");
                            }
                            for (const k of Object.keys(props)) {
                                if (Object.prototype.hasOwnProperty.call(backfill, k.toUpperCase())) delete props[k];
                            }
                            Object.assign(props, backfill);
                            loginObj.props = asStr ? JSON.stringify(props) : props;
                            respObj.unisdk_login_json = base64EncodeUtf8(JSON.stringify(loginObj));
                            finalBody = JSON.stringify(respObj);
                        }
                    }
                }
            } catch (_) {}
            log("uni_sauth official [" + pathGameId + "]", "http=" + statusCode);
            return finalBody !== rawBody ? doneOnce({ body: finalBody }) : doneOnce({});
        }

        let resInfo = "http=" + statusCode;
        try {
            let respObj = JSON.parse(rawBody);
            resInfo += ",code=" + String(respObj && respObj.code);
            if (plan.savedQrUid && isPlainObject(respObj) && (respObj.code === 401 || respObj.code === "401")) {
                const st = loadState();
                const g = getGameState(st, pathGameId);
                const rec = findSavedQrUser(g, plan.savedQrUid);
                const rp = isPlainObject(plan.savedQrReplay) ? plan.savedQrReplay : null;
                const gameProfile = getGame(pathGameId);
                const nowSec = Math.floor(Date.now() / 1000);
                const refExp = rec && rec.refreshToken ? parseJwtExp(rec.refreshToken) : 0;
                const refValid = Boolean(rec && rec.refreshToken && (!refExp || nowSec < refExp - 60));
                let shouldDelete = false;
                if (rp && gameProfile && refValid && !rp.didPreRefresh && !rp.preRefreshRejected) {
                    try {
                        const refRes = await refreshNeteaseQrAccessToken(gameProfile, rp.url, pathGameId, rec.refreshToken);
                        if (refRes.ok && refRes.token) {
                            rec.sauth = Object.assign({}, isPlainObject(rec.sauth) ? rec.sauth : {}, { access_token: refRes.token });
                            rec.refreshedAt = Date.now();
                            if (isPlainObject(g.savedQrSauth) && String(g.savedQrSauth.uid || "") === plan.savedQrUid) g.savedQrSauth = rec;
                            saveState(st);
                            const replay = await replaySavedQrUniSauth(gameProfile, rp, refRes.token);
                            if (replay && typeof replay.body === "string") {
                                let replayObj = null;
                                try { replayObj = JSON.parse(replay.body); } catch (_) {}
                                if (Number(replay.statusCode) === 200 && isPlainObject(replayObj) && (replayObj.code === 200 || replayObj.code === "200")) {
                                    respObj = replayObj;
                                    statusCode = 200;
                                    finalBody = replay.body;
                                    replayed = true;
                                    resInfo = "http=200,code=200,replayed=1";
                                    if (isPlainObject(plan.seedObj)) plan.seedObj.access_token = refRes.token;
                                    log("mpay saved_qr_401_recovered", "game=" + pathGameId + " uid=" + plan.savedQrUid);
                                } else if (isPlainObject(replayObj) && (replayObj.code === 401 || replayObj.code === "401")) {
                                    shouldDelete = true;
                                }
                            }
                        } else if (refRes.rejected) {
                            shouldDelete = true;
                        }
                    } catch (err) {
                        log("mpay saved_qr_401_retry_err", formatErr(err));
                    }
                } else if (!refValid || !rp || rp.didPreRefresh || rp.preRefreshRejected) {
                    shouldDelete = true;
                }
                if (shouldDelete) {
                    if (isPlainObject(g.savedQrUsers)) delete g.savedQrUsers[plan.savedQrUid];
                    if (isPlainObject(g.savedQrSauth) && String(g.savedQrSauth.uid || "") === plan.savedQrUid) g.savedQrSauth = null;
                    saveState(st);
                    log("mpay saved_qr_expired", "game=" + pathGameId + " uid=" + plan.savedQrUid);
                }
            }
            if (isPlainObject(respObj) && respObj.code !== 200 && respObj.code !== "200") {
                const errMsg = respObj.status || respObj.msg || respObj.message || respObj.reason || "";
                if (errMsg) resInfo += ",msg=" + String(errMsg);
            }
            if (statusCode === 200 && isPlainObject(respObj) && (respObj.code === 200 || respObj.code === "200")) {
                const loginObj = JSON.parse(base64DecodeUtf8(respObj.unisdk_login_json));
                if (plan.qrRefreshUid && isPlainObject(loginObj) && isPlainObject(loginObj.oauth2)) {
                    const st = loadState();
                    const g = getGameState(st, pathGameId);
                    if (syncSavedQrOauth2(g, pathGameId, plan.qrRefreshUid, loginObj)) {
                        saveState(st);
                    }
                }
                if (isPlainObject(loginObj) && isPlainObject(plan.seedObj)) {
                    const seedJson = JSON.stringify(plan.seedObj);
                    const finalUid = String(loginObj.sdkuid || plan.uid);
                    const strMap = Object.assign({}, plan.seedObj);
                    if (typeof loginObj.username === "string") strMap.username = loginObj.username;
                    const sauthStr = plan.useSimulatorBridge
                        ? buildSimulatorSauthStr(plan.seedObj, plan.loginCh, plan.appCh, typeof loginObj.username === "string" ? loginObj.username : "", Boolean(plan.strictUrlEncodeValues), finalUid)
                        : plan.strictUrlEncodeValues
                            ? Object.keys(strMap).map((k) => k + "=" + quoteStrict(strMap[k])).join("&")
                            : encodeUrlQueryAllowed(Object.keys(strMap).map((k) => k + "=" + String(strMap[k])).join("&"));

                    let props = loginObj.props;
                    let asStr = false;
                    if (props === undefined || props === null) props = {};
                    else if (typeof props === "string") { asStr = true; props = JSON.parse(props); }

                    if (isPlainObject(props)) {
                        const backfill = {
                            SAUTH_JSON: seedJson,
                            SAUTH_STR: sauthStr,
                            LOGIN_CHANNEL: plan.useSimulatorBridge ? "netease_simulator" : plan.loginCh,
                            APP_CHANNEL: plan.appCh,
                            SOURCE_APP_CHANNEL: plan.appCh,
                            SOURCE_PLATFORM: "ad",
                            UID: finalUid,
                            UIN: finalUid,
                            CHANNEL_UID: finalUid,
                            SDK_CHANNEL_ID: plan.loginCh,
                            SESSION: plan.sessionToken,
                            EXT_ACCESS_TOKEN: "",
                            EXT_ACCOUNT_ID: "",
                        };
                        if (plan.useSimulatorBridge) backfill.PAY_CHANNEL = plan.appCh;
                        if (typeof loginObj.username === "string" && loginObj.username) {
                            backfill.FULL_UIN = loginObj.username;
                            if (plan.useSimulatorBridge) backfill.FULL_UID = loginObj.username;
                        }
                        if (plan.injectPlatformProp || plan.useSimulatorBridge) {
                            backfill.PLATFORM = "ad";
                        }
                        for (const k of Object.keys(props)) {
                            if (Object.prototype.hasOwnProperty.call(backfill, k.toUpperCase())) delete props[k];
                        }
                        Object.assign(props, backfill);
                        loginObj.props = asStr ? JSON.stringify(props) : props;
                        respObj.unisdk_login_json = base64EncodeUtf8(JSON.stringify(loginObj));
                        finalBody = JSON.stringify(respObj);
                        const dom = typeof loginObj.username === "string" && loginObj.username.indexOf("@") !== -1
                            ? loginObj.username.slice(loginObj.username.indexOf("@"))
                            : "none";
                        resInfo += ",dom=" + dom;
                    }
                }
            }
        } catch (err) {
            resInfo += ",err=" + formatErr(err);
        }

        notify((plan.gameName || pathGameId) + " " + plan.channel, "ref=" + plan.diag, resInfo);
        if (replayed) {
            return origStatusCode !== 200 ? doneOnce({ status: 200, body: finalBody }) : doneOnce({ body: finalBody });
        }
        return finalBody !== rawBody ? doneOnce({ body: finalBody }) : doneOnce({});
    }

    // ── Safari Control Panel + Inline QR SVG Encoder ──────────

    function summarizeState(state, gameId) {
        const gid = resolveGameId(gameId || state.panelGame);
        const game = getGame(gid);
        const gs = getGameState(state, gid);
        const modesForGame = getModesForGame(gid);
        const games = Object.keys(GAMES).map((id) => {
            const g = GAMES[id];
            const st = getGameState(state, id);
            const activeMeta = MODES.find((m) => m.id === st.activeMode);
            return {
                id,
                name: g.name,
                activeMode: st.activeMode,
                activeModeName: activeMeta ? (activeMeta.shortName || activeMeta.name) : st.activeMode,
                channelCount: Object.keys(g.channels || {}).length,
            };
        });
        const list = modesForGame.map((m) => {
            if (m.auth === "none") {
                return {
                    id: m.id,
                    name: m.name,
                    shortName: m.shortName || m.name,
                    desc: m.desc,
                    auth: m.auth,
                    active: gs.activeMode === m.id,
                    loggedIn: true,
                    nick: "",
                    updatedAt: 0,
                };
            }
            const bucket = getChannelBucket(gs, m.id);
            const activeEntry = bucket.list.find((e) => e.id === bucket.activeId) || bucket.list[0] || null;
            const c = activeEntry ? activeEntry.cred : null;
            const accounts = bucket.list.map((e) => {
                const ec = e.cred || {};
                const acc = {
                    id: e.id,
                    nick: ec.nick ? String(ec.nick) : e.id,
                    uid: extractChannelUid(m.id, ec),
                    updatedAt: ec.updatedAt ? Number(ec.updatedAt) : 0,
                };
                if (m.id === "nearme_vivo" && Array.isArray(ec.subAccounts)) {
                    acc.subAccounts = ec.subAccounts;
                    acc.subOpenId = ec.subOpenId || "";
                }
                if (m.id === "oppo" && Array.isArray(ec.subAccounts)) {
                    acc.subAccounts = ec.subAccounts;
                    acc.subOpenId = ec.chosenAccountId || "";
                }
                if (m.id === "uc_platform" && Array.isArray(ec.subAccounts)) {
                    acc.subAccounts = ec.subAccounts;
                    acc.subOpenId = ec.accountId || "";
                }
                return acc;
            });
            const item = {
                id: m.id,
                name: m.name,
                shortName: m.shortName || m.name,
                desc: m.desc,
                auth: m.auth,
                active: gs.activeMode === m.id,
                loggedIn: Boolean(c),
                nick: c && c.nick ? String(c.nick) : "",
                updatedAt: c && c.updatedAt ? Number(c.updatedAt) : 0,
                activeAccountId: bucket.activeId || "",
                accounts,
            };
            if (m.id === "nearme_vivo" && c && Array.isArray(c.subAccounts)) {
                item.subAccounts = c.subAccounts;
                item.subOpenId = c.subOpenId || "";
            }
            if (m.id === "oppo" && c && Array.isArray(c.subAccounts)) {
                item.subAccounts = c.subAccounts;
                item.subOpenId = c.chosenAccountId || "";
            }
            if (m.id === "uc_platform" && c && Array.isArray(c.subAccounts)) {
                item.subAccounts = c.subAccounts;
                item.subOpenId = c.accountId || "";
            }
            return item;
        });
        const appScheme = String((game && game.app_scheme) || "").trim();
        return {
            version: SCRIPT_VERSION,
            platform: PLATFORM_ID,
            platformLabel: PLATFORM_LABEL,
            gameId: gid,
            gameName: game ? game.name : gid,
            appScheme,
            qrRemember: Boolean(state.qrRemember),
            games,
            activeMode: gs.activeMode,
            modes: list,
        };
    }

    function renderPanelHtml() {
        return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><meta name="color-scheme" content="light dark">
<title>网易多渠道控制台</title>
<style>
:root{--bg:#f2f4f8;--card:#fff;--text:#111827;--muted:#6b7280;--accent:#2563eb;--accent-bg:#eff6ff;--ok:#16a34a;--ok-bg:#dcfce7;--danger:#dc2626;--danger-bg:#fee2e2;--border:#e5e7eb;--soft:#f8fafc}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;padding:12px 12px 24px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:var(--bg);color:var(--text)}
.wrap{max-width:480px;margin:0 auto}
.head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 10px}
.head h1{font-size:18px;font-weight:700;margin:0;letter-spacing:-.2px}
.links{display:flex;align-items:center;gap:6px;flex-shrink:0}
.gh{font-size:12px;font-weight:600;color:var(--accent);text-decoration:none;background:#e8efff;padding:4px 10px;border-radius:999px;white-space:nowrap}
.bili{font-size:12px;font-weight:600;color:#e85382;text-decoration:none;background:#ffeef3;padding:4px 10px;border-radius:999px;white-space:nowrap}
.tabs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.tab{appearance:none;border:1px solid var(--border);background:var(--card);color:var(--text);border-radius:999px;padding:6px 11px;font-size:13px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:5px;line-height:1.2}
.tab.active{background:var(--accent);border-color:var(--accent);color:#fff}
.tab .tmode{font-size:10px;font-weight:600;padding:1px 5px;border-radius:999px;background:#eef2ff;color:var(--accent)}
.tab.active .tmode{background:rgba(255,255,255,.22);color:#fff}
.card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:12px;margin-bottom:10px;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.sec-h{display:flex;align-items:center;justify-content:space-between;margin:0 0 8px}
.sec-t{font-size:13px;font-weight:700;color:#374151}
.sec-m{font-size:11px;color:var(--muted)}
.off-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.off-btn{appearance:none;border:1px solid var(--border);background:var(--soft);color:var(--text);border-radius:10px;padding:9px 10px;font-size:13px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:6px}
.off-btn.active{border-color:var(--accent);background:var(--accent-bg);color:var(--accent)}
.off-tag{font-size:11px;font-weight:600;color:var(--muted)}
.off-btn.active .off-tag{color:var(--accent)}
.act-bar{margin-top:8px;padding:7px 10px;border-radius:10px;background:var(--accent-bg);color:var(--accent);font-size:12px;font-weight:600;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer}
.act-bar .ab-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.act-bar .ab-go{font-size:11px;opacity:.85;white-space:nowrap}
.div{height:1px;background:var(--border);margin:10px 0}
.opt{display:flex;align-items:center;justify-content:space-between;gap:10px}
.opt .ot{font-size:13px;font-weight:600}.opt .od{font-size:11px;color:var(--muted);margin-top:1px}
.sw{position:relative;display:inline-block;width:40px;height:24px;flex:0 0 40px}
.sw input{opacity:0;width:0;height:0;position:absolute}
.sw span{position:absolute;inset:0;background:#d1d5db;border-radius:999px;transition:.2s;cursor:pointer}
.sw span:before{content:"";position:absolute;width:20px;height:20px;left:2px;top:2px;background:#fff;border-radius:50%;transition:.2s;box-shadow:0 1px 2px rgba(0,0,0,.2)}
.sw input:checked+span{background:var(--accent)}
.sw input:checked+span:before{transform:translateX(16px)}
.cgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
.ctile{appearance:none;border:1px solid var(--border);background:var(--soft);color:var(--text);border-radius:10px;padding:8px 6px;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:52px;position:relative;text-align:center}
.ctile.sel{border-color:#111827;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.06)}
.ctile.active{border-color:var(--accent);background:var(--accent-bg)}
.ctile .cn{font-size:13px;font-weight:700;line-height:1.15;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ctile .cs{font-size:11px;font-weight:600;color:var(--muted);line-height:1.1}
.ctile .cs.ok{color:var(--ok)}.ctile .cs.on{color:var(--accent)}.ctile .cs.warn{color:var(--danger)}
.detail{margin-top:10px;padding-top:10px;border-top:1px solid var(--border)}
.dhead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.dtitle{font-size:14px;font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dacts{display:flex;align-items:center;gap:6px;flex-shrink:0}
.vbtn{width:30px;height:30px;padding:0;border-radius:8px;background:var(--soft);border:1px solid var(--border);color:var(--muted);flex:0 0 30px}
.vbtn:active{background:#e5e7eb}
.vbtn.exp{color:var(--danger);border-color:#fca5a5;background:var(--danger-bg)}
.vbtn:disabled{opacity:.7;cursor:default}
.vbtn svg{width:15px;height:15px;display:block}
.vbtn.spin svg{animation:vspin .85s linear infinite}
@keyframes vspin{from{transform:rotate(0)}to{transform:rotate(360deg)}}
.dempty{font-size:12px;color:var(--muted);padding:4px 2px}
.abar{display:flex;align-items:center;gap:6px}
.asel{flex:1;min-width:0;height:36px;padding:0 10px;border-radius:10px;border:1px solid var(--border);background:var(--soft);color:var(--text);font-size:13px;font-weight:600}
.asel.on{border-color:var(--accent);background:var(--accent-bg);color:var(--accent)}
.abar .usebtn{flex:0 0 auto;height:36px;padding:0 11px;font-size:12px;border-radius:10px;white-space:nowrap}
.abar .adel{width:34px;height:36px;flex:0 0 34px;border:1px solid var(--border);border-radius:10px;background:var(--soft)}
.subrow{margin-top:7px}
.alist{display:flex;flex-direction:column;gap:6px}
.aitem{border:1px solid var(--border);border-radius:10px;background:var(--soft);overflow:hidden}
.aitem.on{border-color:var(--accent);background:var(--accent-bg)}
.arow{display:flex;align-items:center;gap:6px;padding:4px 6px 4px 10px}
.apick{appearance:none;border:0;background:transparent;color:inherit;flex:1;min-width:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 0;cursor:pointer;text-align:left}
.aleft{display:flex;align-items:center;gap:8px;min-width:0;flex:1}
.adot{width:8px;height:8px;border-radius:50%;background:#cbd5e1;flex:0 0 8px}
.aitem.sel .adot{background:var(--ok)}
.aitem.on .adot{background:var(--accent)}
.ainfo{min-width:0;flex:1}
.anick{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.atag{font-size:11px;font-weight:600;padding:2px 7px;border-radius:999px;background:#e5e7eb;color:#4b5563;white-space:nowrap;flex:0 0 auto}
.aitem.on .atag{background:var(--accent);color:#fff}
.adel{appearance:none;border:0;background:transparent;color:var(--muted);width:28px;height:28px;border-radius:8px;font-size:16px;line-height:1;cursor:pointer;flex:0 0 28px;display:inline-flex;align-items:center;justify-content:center}
.adel:active{background:var(--danger-bg);color:var(--danger)}
.subwrap{padding:0 10px 8px 26px}
.subsel{width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--border);font-size:12px;background:#fff;color:var(--text)}
.upd{background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:10px 12px;margin-bottom:10px;display:none}
.upd-h{display:flex;align-items:center;justify-content:space-between;gap:8px}
.upd-t{font-size:13px;font-weight:700;color:#92400e}
.upd-d{font-size:12px;color:#78350f;margin:4px 0 8px;line-height:1.45}
.upd-a{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.foot{font-size:11px;color:var(--muted);text-align:center;line-height:1.5;margin:6px 4px 0}
.fver{margin-top:4px;font-size:11px;color:#9ca3af;display:flex;align-items:center;justify-content:center;gap:6px}
.fver-btn{appearance:none;border:0;background:transparent;color:var(--accent);font-size:11px;font-weight:600;padding:0;cursor:pointer;text-decoration:underline}
.cl-box{text-align:left;max-width:420px}
.cl-body{margin:10px 0 12px;max-height:60vh;overflow-y:auto;-webkit-overflow-scrolling:touch;font-size:12.5px;line-height:1.55;color:#374151;border-top:1px solid var(--border);border-bottom:1px solid var(--border);padding:8px 2px}
.cl-body h3{font-size:13.5px;font-weight:700;color:var(--text);margin:12px 0 5px}
.cl-body h3:first-child{margin-top:2px}
.cl-body ul{margin:0 0 6px;padding-left:18px}
.cl-body li{margin:3px 0}
.cl-body code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;background:var(--soft);border:1px solid var(--border);padding:0 4px;border-radius:4px}
.cl-empty{text-align:center;color:var(--muted);padding:24px 8px}
.btns{display:flex;flex-wrap:wrap;gap:8px}
button,a.btn{appearance:none;border:0;margin:0;border-radius:9px;padding:7px 12px;font-family:inherit;font-size:13px;font-weight:600;line-height:1.25;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
button.sm,a.btn.sm,.sm{padding:5px 10px;font-size:12px;line-height:1.25;border-radius:8px;min-height:28px}
.primary{background:var(--accent);color:#fff}.ghost{background:#f3f4f6;color:var(--text)}.danger{background:var(--danger-bg);color:var(--danger)}
select,input{padding:8px 10px;border-radius:8px;border:1px solid var(--border);font-size:14px;background:#fff;max-width:100%}
.frow{display:flex;gap:8px;margin:10px 0}.frow input{flex:1;min-width:0}
.modal{position:fixed;inset:0;background:rgba(0,0,0,.5);display:none;align-items:center;justify-content:center;padding:16px;z-index:99}
.modal.open{display:flex}.mbox{background:#fff;border-radius:16px;padding:18px;width:100%;max-width:360px;text-align:center}
.title{font-size:16px;font-weight:700}
#qrBox{margin:12px auto;min-height:220px;display:flex;align-items:center;justify-content:center}
#qrBox img,#qrBox svg{width:220px;height:220px;border-radius:8px;border:1px solid var(--border);background:#fff}
.tip{font-size:13px;color:var(--muted);margin:8px 0 12px;line-height:1.5}.status{font-size:13px;font-weight:600;margin:6px 0}
.toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;padding:8px 14px;border-radius:14px;font-size:12px;line-height:1.4;max-width:calc(100vw - 24px);text-align:center;display:none;z-index:120}
.cap-box{display:none;margin:10px 0 4px}
.cap-hd{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted);margin:0 auto 6px;max-width:310px}
.cap-stage{position:relative;width:100%;max-width:310px;margin:0 auto;overflow:hidden;border-radius:10px;background:var(--soft);touch-action:none;user-select:none;-webkit-user-select:none}
.cap-bg{display:block;width:100%;height:auto;pointer-events:none;-webkit-user-drag:none}
.cap-piece{position:absolute;left:0;top:0;height:auto;pointer-events:none;-webkit-user-drag:none}
.cap-track{position:relative;width:100%;max-width:310px;height:40px;margin:10px auto 0;border-radius:20px;background:var(--soft);border:1px solid var(--border);touch-action:none;user-select:none;-webkit-user-select:none;overflow:hidden}
.cap-fill{position:absolute;left:0;top:0;bottom:0;width:0;background:var(--accent-bg);pointer-events:none}
.cap-hint{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--muted);pointer-events:none;transition:opacity .12s}
.cap-thumb{position:absolute;left:2px;top:2px;width:44px;height:34px;border-radius:17px;background:var(--accent);color:#fff;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:700;cursor:grab;box-shadow:0 2px 6px rgba(0,0,0,.18);touch-action:none}
.cap-thumb.busy{opacity:.6;cursor:default}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--card:#161b22;--text:#f3f4f6;--muted:#9ca3af;--accent:#60a5fa;--accent-bg:rgba(59,130,246,.16);--ok:#4ade80;--ok-bg:rgba(34,197,94,.16);--danger:#f87171;--danger-bg:rgba(239,68,68,.16);--border:#2b323d;--soft:#1f2630}.gh{background:rgba(59,130,246,.18);color:#93c5fd}.bili{background:rgba(232,83,130,.18);color:#f9a8d4}.tab .tmode{background:rgba(96,165,250,.18)}.tab.active,.primary{background:#2563eb;border-color:#2563eb;color:#fff}.sec-t,.cl-body{color:#d1d5db}.sw span{background:#374151}.ctile.sel{border-color:#93c5fd;background:#1f2937}.vbtn:active{background:#374151}.vbtn.exp{border-color:rgba(248,113,113,.45)}.subsel,select,input{background:#1f2630;color:var(--text)}.ghost{background:#252d3a;color:var(--text)}.mbox{background:var(--card);border:1px solid var(--border)}.upd{background:#2a2210;border-color:#6b4f15}.upd-t{color:#fcd34d}.upd-d{color:#fde68a}.fver{color:#6b7280}.toast{background:#262f3d;color:#f9fafb;border:1px solid var(--border)}#qrBox img,#qrBox svg{background:#fff;padding:6px}}
</style></head><body>
<div class="wrap">
  <div class="head">
    <h1>网易多渠道</h1>
    <div class="links">
      <a class="bili" href="https://space.bilibili.com/330170655" target="_blank" rel="noopener noreferrer">Bilibili ↗</a>
      <a class="gh" href="https://github.com/Naptila/netease-android" target="_blank" rel="noopener noreferrer">GitHub ↗</a>
    </div>
  </div>
  <div class="tabs" id="gameTabs"></div>
  <div id="updBar" class="upd"></div>
  <div id="list"><div class="card" style="text-align:center;color:var(--muted);font-size:13px">加载中...</div></div>
  <div class="foot">切换模式或账号后，在游戏内重新登录或重开生效；第三方渠道服请点「渠道服秒登(扫码)」或「扫码登录」。<div class="fver"><span>v${SCRIPT_VERSION} · ${PLATFORM_LABEL}</span><span>·</span><button type="button" class="fver-btn" onclick="openChangelog()">更新日志</button><span>·</span><button type="button" class="fver-btn" id="chkUpdBtn" onclick="checkUpdate(true)">检查更新</button></div></div>
</div>
<div class="modal" id="qrModal"><div class="mbox">
  <div class="title" id="qrTitle">扫码登录</div>
  <div id="qrBox">加载中...</div>
  <div id="qrCapBox" style="display:none;width:300px;max-width:100%;margin:10px auto;padding:10px;border-radius:12px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.08)"></div>
  <div class="status" id="qrStatus">等待扫码...</div>
  <div class="tip" id="qrTip"></div>
  <div class="btns" style="justify-content:center">
    <a class="btn primary" id="qrWebBtn" target="_blank" style="display:none">本机网页登录</a>
    <button type="button" class="primary" id="qrGrantBtn" onclick="confirmQrGrant()" style="display:none">确认授权</button>
    <button class="ghost" onclick="closeQr()">关闭</button>
  </div>
</div></div>
<div class="modal" id="ucModal"><div class="mbox">
  <div class="title" id="ucTitle">短信验证码登录</div>
  <div id="ucStep1">
    <div class="frow">
      <input id="ucCc" value="86" style="flex:0 0 64px;text-align:center" placeholder="区号">
      <input id="ucPhone" type="tel" placeholder="请输入手机号">
    </div>
    <div class="frow">
      <input id="ucCode" type="tel" maxlength="6" placeholder="短信验证码">
      <button class="ghost" id="ucSendBtn" onclick="ucSend()">发送验证码</button>
    </div>
    <div id="m233CapBox" class="cap-box">
      <div class="cap-hd"><span id="m233CapTip">向右拖动滑块完成拼图</span><button type="button" class="ghost sm" onclick="m233ReloadCaptcha()">换一张</button></div>
      <div id="m233CapStage" class="cap-stage">
        <img id="m233CapBg" class="cap-bg" alt="">
        <img id="m233CapPiece" class="cap-piece" alt="">
      </div>
      <div id="m233CapTrack" class="cap-track">
        <div id="m233CapFill" class="cap-fill"></div>
        <div id="m233CapHint" class="cap-hint">向右拖动滑块对齐缺口</div>
        <div id="m233CapThumb" class="cap-thumb">&rarr;</div>
      </div>
    </div>
    <div class="btns" style="justify-content:center;margin-top:12px">
      <button class="primary" id="ucLoginBtn" onclick="ucSubmit()">登录</button>
      <button class="ghost" onclick="closeUc()">关闭</button>
    </div>
  </div>
  <div class="status" id="ucStatus"></div>
</div></div>
<div class="modal" id="clModal"><div class="mbox cl-box">
  <div class="title">更新日志</div>
  <div class="cl-body" id="clBody"><div class="cl-empty">加载中...</div></div>
  <div class="btns" style="justify-content:center">
    <a class="btn ghost sm" href="https://github.com/Naptila/netease-android/blob/main/CHANGELOG.md" target="_blank" rel="noopener noreferrer">GitHub 查看 ↗</a>
    <button class="primary sm" onclick="closeChangelog()">关闭</button>
  </div>
</div></div>
<div class="toast" id="toast"></div>
<script>
// Minimal pure-JS QR Code (Byte mode, ECC-L, Versions 1..14, up to 458 UTF-8 bytes)
const QR=(()=>{
const EXP=new Uint8Array(512),LOG=new Uint8Array(256);
for(let i=0,x=1;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x&256)x^=285;}
for(let i=255;i<512;i++)EXP[i]=EXP[i-255];
const mul=(a,b)=>a&&b?EXP[LOG[a]+LOG[b]]:0;
function rsGen(n){let p=[1];for(let i=0;i<n;i++){const q=new Array(p.length+1).fill(0);for(let j=0;j<p.length;j++){q[j]^=p[j];q[j+1]^=mul(p[j],EXP[i]);}p=q;}return p;}
function rsRem(data,ec){const gen=rsGen(ec),r=new Uint8Array(ec);for(const b of data){const f=b^r[0];r.copyWithin(0,1);r[ec-1]=0;if(f)for(let i=0;i<ec;i++)r[i]^=mul(gen[i+1],f);}return r;}
// [version, totalCodewords, ecPerBlock, blocksG1, dataG1, blocksG2, dataG2, alignPos]
const VER=[
  [1,26,7,1,19,0,0,[]],[2,44,10,1,34,0,0,[6,18]],[3,70,15,1,55,0,0,[6,22]],
  [4,100,20,1,80,0,0,[6,26]],[5,134,26,1,108,0,0,[6,30]],[6,172,18,2,68,0,0,[6,34]],
  [7,196,20,2,78,0,0,[6,22,38]],[8,242,24,2,97,0,0,[6,24,42]],[9,292,30,2,116,0,0,[6,26,46]],
  [10,346,18,2,68,2,69,[6,28,50]],[11,404,20,4,81,0,0,[6,30,54]],[12,466,24,2,92,2,93,[6,32,58]],
  [13,532,26,4,107,0,0,[6,34,62]],[14,581,30,3,115,1,116,[6,26,46,66]]
];
function bchFmt(d){let r=d<<10;for(let i=14;i>=10;i--)if((r>>i)&1)r^=0x537<<(i-10);return((d<<10)|r)^0x5412;}
function bchVer(v){let r=v<<12;for(let i=17;i>=12;i--)if((r>>i)&1)r^=0x1f25<<(i-12);return(v<<12)|r;}
function toUtf8(s){return Array.from(new TextEncoder().encode(s));}
function renderSvg(text){
  const bytes=toUtf8(text);
  let cfg=null;
  for(const v of VER){
    const cap=v[3]*v[4]+v[5]*v[6];
    const hdrBits=4+(v[0]<10?8:16);
    if(Math.ceil((hdrBits+bytes.length*8)/8)<=cap){cfg=v;break;}
  }
  if(!cfg)throw new Error("QR text too long");
  const [ver,,ec,b1,d1,b2,d2,align]=cfg,size=ver*4+17,cap=b1*d1+b2*d2;
  const bits=[];const push=(val,len)=>{for(let i=len-1;i>=0;i--)bits.push((val>>i)&1);};
  push(4,4);push(bytes.length,ver<10?8:16);for(const b of bytes)push(b,8);
  for(let i=0;i<4&&bits.length<cap*8;i++)bits.push(0);
  while(bits.length%8)bits.push(0);
  const cw=[];for(let i=0;i<bits.length;i+=8){let v=0;for(let j=0;j<8;j++)v=(v<<1)|bits[i+j];cw.push(v);}
  for(let p=0;cw.length<cap;p++)cw.push(p&1?0x11:0xec);
  const blocks=[],ecs=[];let idx=0;
  for(let i=0;i<b1;i++){const sl=cw.slice(idx,idx+d1);idx+=d1;blocks.push(sl);ecs.push(rsRem(sl,ec));}
  for(let i=0;i<b2;i++){const sl=cw.slice(idx,idx+d2);idx+=d2;blocks.push(sl);ecs.push(rsRem(sl,ec));}
  const final=[];const maxD=Math.max(d1,d2);
  for(let i=0;i<maxD;i++)for(const b of blocks)if(i<b.length)final.push(b[i]);
  for(let i=0;i<ec;i++)for(const e of ecs)final.push(e[i]);
  const mat=Array.from({length:size},()=>new Int8Array(size));
  const res=Array.from({length:size},()=>new Uint8Array(size));
  const set=(r,c,v)=>{if(r>=0&&c>=0&&r<size&&c<size){mat[r][c]=v?1:0;res[r][c]=1;}};
  const finder=(r0,c0)=>{for(let dr=-1;dr<=7;dr++)for(let dc=-1;dc<=7;dc++){
    const inb=dr>=0&&dr<=6&&dc>=0&&dc<=6;
    const on=inb&&(dr===0||dr===6||dc===0||dc===6||(dr>=2&&dr<=4&&dc>=2&&dc<=4));
    set(r0+dr,c0+dc,on);
  }};
  finder(0,0);finder(0,size-7);finder(size-7,0);
  for(const r of align)for(const c of align){
    if(res[r][c])continue;
    for(let dr=-2;dr<=2;dr++)for(let dc=-2;dc<=2;dc++)set(r+dr,c+dc,Math.max(Math.abs(dr),Math.abs(dc))!==1);
  }
  for(let i=8;i<size-8;i++){set(6,i,!(i&1));set(i,6,!(i&1));}
  for(let i=0;i<9;i++){if(!res[8][i])set(8,i,0);if(!res[i][8])set(i,8,0);}
  for(let i=0;i<8;i++){set(8,size-1-i,0);set(size-1-i,8,0);}
  set(size-8,8,1);
  if(ver>=7){const vb=bchVer(ver);for(let i=0;i<18;i++){const bit=(vb>>i)&1,r=Math.floor(i/3),c=size-11+(i%3);set(r,c,bit);set(c,r,bit);}}
  let bi=0,up=true;
  for(let col=size-1;col>=1;col-=2){
    if(col===6)col--;
    for(let step=0;step<size;step++){
      const r=up?size-1-step:step;
      for(let d=0;d<2;d++){
        const c=col-d;if(res[r][c])continue;
        const bit=bi<final.length*8?(final[bi>>3]>>(7-(bi&7)))&1:0;bi++;
        // Mask 0: (r+c)%2===0
        mat[r][c]=bit^(((r+c)&1)===0?1:0);
      }
    }
    up=!up;
  }
  const fmt=bchFmt((1<<3)|0); // ECC-L (01) + Mask 0 (000)
  const fbits=(i)=>(fmt>>i)&1;
  for(let i=0;i<=5;i++){mat[8][i]=fbits(14-i);mat[size-1-i][8]=fbits(14-i);}
  mat[8][7]=fbits(8);mat[8][8]=fbits(7);mat[7][8]=fbits(6);
  for(let i=0;i<6;i++)mat[5-i][8]=fbits(5-i);
  for(let i=0;i<7;i++)mat[8][size-1-i]=fbits(i);
  mat[8][size-8]=fbits(7);mat[size-7][8]=fbits(8);
  const pad=4,vb=size+pad*2;let path="";
  for(let r=0;r<size;r++)for(let c=0;c<size;c++)if(mat[r][c])path+="M"+(c+pad)+","+(r+pad)+"h1v1h-1z";
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+vb+' '+vb+'"><rect width="'+vb+'" height="'+vb+'" fill="#fff"/><path d="'+path+'" fill="#000"/></svg>';
}
return {renderSvg};
})();

const PANEL_PREFIX="${PANEL_PATH}";
let curGame=(new URLSearchParams(location.search)).get("game")||"";
let curGameName="当前游戏";
let curSelCh="",lastState=null;
let pollTimer=null,activeQrCh=null,polling=false,pollAbort=null,qrStartAbort=null,pollStartedAt=0,pollSeq=0,qrDone=true,lastResumeAt=0,toastTimer=null;
function esc(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function toast(m){const t=document.getElementById("toast");t.textContent=m;t.style.display="block";if(toastTimer)clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.style.display="none",2200);}
function withGame(p){if(!curGame)return p;return p+(p.indexOf("?")>=0?"&":"?")+"game="+encodeURIComponent(curGame);}
let verifyingKey="";const verifyState={};
function vKey(ch,aid){return curGame+":"+ch+":"+(aid||"");}
function clearVerifyChannel(ch){const p=curGame+":"+ch+":";for(const k of Object.keys(verifyState)){if(k.indexOf(p)===0)delete verifyState[k];}}
async function api(p,opt){const r=await fetch(PANEL_PREFIX+"/api/"+withGame(p),opt);if(r.status===404||r.status>=500||r.status<200)throw new Error("HTTP "+r.status);return r.json();}
function renderAll(st){
  if(!st)return;
  lastState=st;
  curGame=st.gameId||curGame;
  curGameName=st.gameName||curGame||"当前游戏";
  const tabsEl=document.getElementById("gameTabs");
  if(Array.isArray(st.games)&&st.games.length){
    tabsEl.innerHTML=st.games.map(g=>{
      const act=g.id===curGame?' active':'';
      const tag=g.activeMode&&g.activeMode!=="ios"?'<span class="tmode">'+esc(g.activeModeName)+'</span>':'';
      return '<button type="button" class="tab'+act+'" data-game="'+esc(g.id)+'"><span>'+esc(g.name)+'</span>'+tag+'</button>';
    }).join("");
  }
  const modes=Array.isArray(st.modes)?st.modes:[];
  const offModes=modes.filter(m=>m.auth==="none");
  const chModes=modes.filter(m=>m.auth!=="none");
  const activeCh=chModes.find(m=>m.active)||null;
  if(!curSelCh||!chModes.some(m=>m.id===curSelCh)){
    const firstLogged=chModes.find(m=>m.loggedIn);
    curSelCh=(activeCh&&activeCh.id)||(firstLogged&&firstLogged.id)||(chModes[0]&&chModes[0].id)||"";
  }
  const selCh=chModes.find(m=>m.id===curSelCh)||chModes[0]||null;

  let html='<div class="card">';
  html+='<div class="off-grid">'+offModes.map(m=>{
    const on=m.active?' active':'';
    return '<button type="button" class="off-btn'+on+'" data-act="mode" data-id="'+esc(m.id)+'"><span>'+esc(m.shortName||m.name)+'</span><span class="off-tag">'+(m.active?'当前':'切换')+'</span></button>';
  }).join("")+'</div>';
  if(activeCh){
    html+='<div class="act-bar" data-act="focus_ch" data-id="'+esc(activeCh.id)+'"><span class="ab-txt">当前生效：'+esc(activeCh.shortName||activeCh.name)+(activeCh.nick?' · '+esc(activeCh.nick):'')+'</span><span class="ab-go">查看</span></div>';
  }
  if(!activeCh){
    html+='<div class="div"></div>';
    html+='<div class="opt"><div><div class="ot">记住扫码账号</div><div class="od">通用扫码登录免重复扫码</div></div><label class="sw"><input type="checkbox" id="qrRemToggle"'+(st.qrRemember?' checked':'')+'><span></span></label></div>';
  }
  if(st.appScheme){
    html+='<div class="div"></div>';
    html+='<div class="opt"><div class="ot">启动 '+esc(curGameName)+'</div><a class="btn sm primary" style="white-space:nowrap" href="'+esc(st.appScheme)+'://">打开游戏 ↗</a></div>';
  }
  html+='</div>';

  if(chModes.length){
    html+='<div class="card">';
    html+='<div class="sec-h"><span class="sec-t">第三方安卓渠道</span></div>';
    html+='<div class="cgrid">'+chModes.map(m=>{
      const cnt=Array.isArray(m.accounts)?m.accounts.length:(m.loggedIn?1:0);
      const cls=(m.active?' active':'')+(selCh&&selCh.id===m.id?' sel':'');
      const curAid=m.activeAccountId||(Array.isArray(m.accounts)&&m.accounts[0]?m.accounts[0].id:"");
      const vst=curAid?verifyState[vKey(m.id,curAid)]:null;
      const isExp=Boolean(vst&&vst.status==="expired");
      const stTxt=isExp?'已过期':(m.active?'生效中':(cnt>1?(cnt+'个号'):(cnt===1?'已存':'未登录')));
      const stCls=isExp?' warn':(m.active?' on':(cnt>0?' ok':''));
      return '<button type="button" class="ctile'+cls+'" data-act="focus_ch" data-id="'+esc(m.id)+'"><span class="cn">'+esc(m.shortName||m.name)+'</span><span class="cs'+stCls+'">'+stTxt+'</span></button>';
    }).join("")+'</div>';

    if(selCh){
      const accts=Array.isArray(selCh.accounts)?selCh.accounts:[];
      const curAcct=accts.length>0?(accts.find(a=>a.id===selCh.activeAccountId)||accts[0]):null;
      const curAid=curAcct?curAcct.id:"";
      const vk=curAid?vKey(selCh.id,curAid):"";
      const isVer=Boolean(vk&&verifyingKey===vk);
      const vst=vk?(verifyState[vk]||null):null;
      const addLabel=accts.length>0?'+ 添加账号':'登录';
      let addBtn="";
      if(selCh.id==="nearme_vivo"||selCh.id==="oppo"){
        addBtn='<button type="button" class="sm primary" data-act="qr" data-id="'+esc(selCh.id)+'" data-name="'+esc(selCh.name)+'">'+addLabel+'</button>';
      }else if(selCh.auth==="redirect"){
        addBtn='<a class="btn sm primary" href="'+PANEL_PREFIX+'/start/'+encodeURIComponent(selCh.id)+'?game='+encodeURIComponent(curGame)+'">'+addLabel+'</a>';
      }else if(selCh.auth==="sms"){
        addBtn='<button type="button" class="sm primary" data-act="sms" data-id="'+esc(selCh.id)+'" data-name="'+esc(selCh.shortName||selCh.name)+'">'+addLabel+'</button>';
      }else{
        addBtn='<button type="button" class="sm primary" data-act="qr" data-id="'+esc(selCh.id)+'" data-name="'+esc(selCh.name)+'">'+addLabel+'</button>';
      }
      const vCls="vbtn"+(isVer?" spin":(vst&&vst.status==="expired"?" exp":""));
      const verBtn=accts.length>0?('<button type="button" class="'+vCls+'" title="刷新并检测凭证" aria-label="刷新并检测凭证" data-act="verify" data-ch="'+esc(selCh.id)+'" data-aid="'+esc(curAid)+'" data-name="'+esc(selCh.shortName||selCh.name)+'"'+(verifyingKey?' disabled':'')+'><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg></button>'):"";
      html+='<div class="detail"><div class="dhead"><div class="dtitle">'+esc(selCh.name)+'</div><div class="dacts">'+verBtn+addBtn+'</div></div>';
      if(accts.length===0){
        html+='<div class="dempty">暂无已存账号 · '+esc(selCh.desc)+'</div>';
      }else{
        html+='<div class="abar"><select class="asel'+(selCh.active?' on':'')+'" data-act="acct_sel" data-ch="'+esc(selCh.id)+'">'+
          accts.map(a=>{
            const isSel=a.id===curAid;
            const mark=(selCh.active&&isSel)?' (生效中)':'';
            return '<option value="'+esc(a.id)+'"'+(isSel?' selected':'')+'>'+esc(a.nick||a.id)+mark+'</option>';
          }).join("")+'</select>'+
          (selCh.active?'':'<button type="button" class="usebtn primary" data-act="pick_acct" data-ch="'+esc(selCh.id)+'" data-aid="'+esc(curAid)+'">启用</button>')+
          '<button type="button" class="adel" title="移除当前账号" data-act="del_acct" data-ch="'+esc(selCh.id)+'" data-aid="'+esc(curAid)+'">&times;</button></div>';
        if(curAcct&&(selCh.id==="nearme_vivo"||selCh.id==="oppo"||selCh.id==="uc_platform")&&Array.isArray(curAcct.subAccounts)&&curAcct.subAccounts.length>1){
          const subAct=selCh.id==="oppo"?"oppo_sub":(selCh.id==="uc_platform"?"uc_sub":"vivo_sub");
          html+='<div class="subrow"><select class="subsel" data-act="'+subAct+'">'+
            curAcct.subAccounts.map(s=>'<option value="'+esc(s.subOpenId)+'"'+(s.subOpenId===curAcct.subOpenId?' selected':'')+'>小号：'+esc(s.nickName)+'</option>').join("")+
            '</select></div>';
        }
      }
      html+='</div>';
    }
    html+='</div>';
  }
  document.getElementById("list").innerHTML=html;
}
async function refresh(){
  const st=await api("status");
  renderAll(st);
}
document.getElementById("gameTabs").addEventListener("click",e=>{
  const b=e.target.closest("button[data-game]");if(!b)return;
  const g=b.dataset.game;if(!g||g===curGame)return;
  closeQr();closeUc();curGame=g;curSelCh="";
  try{history.replaceState(null,"",PANEL_PREFIX+"?game="+encodeURIComponent(g));}catch(_){}
  refresh();
});
document.getElementById("list").addEventListener("click",e=>{
  const b=e.target.closest("[data-act]");if(!b)return;
  const act=b.dataset.act,id=b.dataset.id;
  if(act==="mode")setMode(id);
  else if(act==="focus_ch"){if(id){curSelCh=id;renderAll(lastState);}}
  else if(act==="pick_acct")selectAccount(b.dataset.ch,b.dataset.aid);
  else if(act==="del_acct")removeAccount(b.dataset.ch,b.dataset.aid);
  else if(act==="verify")verifyChannel(b.dataset.ch,b.dataset.aid,b.dataset.name||b.dataset.ch);
  else if(act==="qr")openQr(id,b.dataset.name||id);
  else if(act==="sms"||act==="uc")openUc(id||"uc_platform",b.dataset.name||"");
});
document.getElementById("list").addEventListener("change",async e=>{
  if(e.target&&e.target.id==="qrRemToggle"){
    const on=e.target.checked;
    const r=await api("qr_remember?on="+(on?"1":"0"));
    e.target.checked=Boolean(r.qrRemember);
    if(lastState)lastState.qrRemember=Boolean(r.qrRemember);
    toast(r.qrRemember?"已开启记住扫码账号":"已关闭记住扫码账号");
    return;
  }
  const s=e.target.closest("select[data-act]");if(!s)return;
  if(s.dataset.act==="acct_sel")selectAccount(s.dataset.ch,s.value);
  else if(s.dataset.act==="vivo_sub")selectVivoSub(s.value);
  else if(s.dataset.act==="oppo_sub")selectOppoSub(s.value);
  else if(s.dataset.act==="uc_sub")selectUcSub(s.value);
});
async function setMode(id){await api("mode?id="+encodeURIComponent(id));toast("已切换，请重新登录 "+curGameName);refresh();}
async function selectAccount(ch,aid){const r=await api("account/select?ch="+encodeURIComponent(ch)+"&aid="+encodeURIComponent(aid));if(r.ok){curSelCh=ch;toast("已切换账号，请重新登录 "+curGameName);}else toast("切换失败");refresh();}
async function removeAccount(ch,aid){const r=await api("account/remove?ch="+encodeURIComponent(ch)+"&aid="+encodeURIComponent(aid));if(r.ok)delete verifyState[vKey(ch,aid)];toast(r.ok?"已移除账号":"移除失败");refresh();}
async function verifyChannel(ch,aid,name){
  if(!ch||verifyingKey)return;
  const g=curGame,vk=g+":"+ch+":"+(aid||"");
  verifyingKey=vk;renderAll(lastState);
  toast("正在检测并刷新「"+name+"」凭证...");
  try{
    const r=await api("verify?ch="+encodeURIComponent(ch));
    verifyingKey="";
    if(curGame!==g){renderAll(lastState);return;}
    if(!r||!r.ok){
      toast("「"+name+"」"+((r&&r.error)||"检测失败"));
      renderAll(lastState);return;
    }
    const resKey=g+":"+ch+":"+(r.accountId||aid||"");
    verifyState[resKey]={status:r.status,message:r.message||"",ts:Date.now()};
    if(r.status==="valid"){
      toast("「"+name+"」"+(r.nick?"（"+r.nick+"）":"")+(r.message||"凭证有效"));
      await refresh();
    }else if(r.status==="expired"){
      toast("「"+name+"」"+(r.message||"凭证已过期，请重新登录"));
      renderAll(lastState);
    }else{
      toast("「"+name+"」检测失败："+(r.message||"网络异常"));
      renderAll(lastState);
    }
  }catch(e){
    verifyingKey="";
    toast("「"+name+"」检测异常："+e);
    renderAll(lastState);
  }
}
async function selectVivoSub(sub){const r=await api("vivo_sub?sub="+encodeURIComponent(sub));toast(r.ok?"已切换 VIVO 小号":"切换失败");refresh();}
async function selectOppoSub(sub){const r=await api("oppo_sub?sub="+encodeURIComponent(sub));toast(r.ok?"已切换 OPPO 小号":"切换失败");refresh();}
async function selectUcSub(sub){toast("正在切换九游小号...");const r=await api("uc_sub?sub="+encodeURIComponent(sub));toast(r&&r.ok?"已切换九游小号":((r&&r.error)||"切换失败"));refresh();}
async function openQr(ch,name){
  closeQr();activeQrCh=ch;qrDone=true;
  document.getElementById("qrTitle").textContent=curGameName+" · "+name;
  const qb=document.getElementById("qrBox");qb.style.display="";qb.innerHTML="正在获取二维码...";
  hideOppoQrCaptcha();
  document.getElementById("qrStatus").textContent="初始化中...";
  document.getElementById("qrTip").textContent="";
  document.getElementById("qrWebBtn").style.display="none";
  const gb=document.getElementById("qrGrantBtn");gb.disabled=false;gb.style.display="none";
  document.getElementById("qrModal").classList.add("open");
  let sc=null,stm=null;
  try{
    if(typeof AbortController!=="undefined"){
      sc=new AbortController();qrStartAbort=sc;
      stm=setTimeout(()=>{try{sc.abort();}catch(_){}},18000);
    }
    const r=await api("qr/start?ch="+encodeURIComponent(ch),sc?{signal:sc.signal}:undefined);
    if(activeQrCh!==ch)return;
    if(!r.ok){document.getElementById("qrStatus").textContent=r.error||"获取失败";document.getElementById("qrBox").innerHTML="";if(r.webUrl){const wb=document.getElementById("qrWebBtn");wb.href=r.webUrl;wb.textContent=r.webLabel||"网页登录";if(r.webUrl.indexOf("http")===0)wb.setAttribute("target","_blank");else wb.removeAttribute("target");wb.style.display="inline-flex";}return;}
    if(r.kind==="img")document.getElementById("qrBox").innerHTML='<img src="'+r.qrImg+'">';
    else document.getElementById("qrBox").innerHTML=QR.renderSvg(r.qrText);
    document.getElementById("qrTip").textContent=r.tip||"";
    document.getElementById("qrStatus").textContent="等待扫码确认...";
    if(r.webUrl){const wb=document.getElementById("qrWebBtn");wb.href=r.webUrl;wb.textContent=r.webLabel||"本机网页登录";if(r.webUrl.indexOf("http")===0)wb.setAttribute("target","_blank");else wb.removeAttribute("target");wb.style.display="inline-flex";}
    qrDone=false;pollLoop();
  }catch(e){if(activeQrCh===ch)document.getElementById("qrStatus").textContent="请求异常："+e;}
  finally{if(stm)clearTimeout(stm);if(qrStartAbort===sc)qrStartAbort=null;}
}
async function pollLoop(){
  if(!activeQrCh||qrDone||polling)return;
  const ch=activeQrCh,seq=++pollSeq;
  const isLong=ch==="huawei"||ch==="honor_sdk";
  polling=true;pollStartedAt=Date.now();
  let ctrl=null,tm=null;
  try{
    if(typeof AbortController!=="undefined"){
      ctrl=new AbortController();pollAbort=ctrl;
      tm=setTimeout(()=>{try{ctrl.abort();}catch(_){}},isLong?18000:10000);
    }
    const r=await api("qr/poll?ch="+encodeURIComponent(ch),ctrl?{signal:ctrl.signal}:undefined);
    if(activeQrCh!==ch||pollSeq!==seq)return;
    if(r.status==="ok"){
      qrDone=true;curSelCh=ch;clearVerifyChannel(ch);
      document.getElementById("qrStatus").textContent="登录成功："+(r.nick||"");
      toast("登录成功，请重新登录 "+curGameName);setTimeout(()=>{closeQr();refresh();},900);return;
    }else if(r.status==="need_grant"){
      qrDone=true;
      document.getElementById("qrBox").style.display="none";
      document.getElementById("qrWebBtn").style.display="none";
      document.getElementById("qrStatus").textContent=r.msg||"该账号尚未授权此游戏";
      document.getElementById("qrTip").textContent=r.tip||"";
      const gb=document.getElementById("qrGrantBtn");gb.disabled=false;gb.style.display="inline-flex";
      return;
    }else if(r.status==="need_captcha"&&ch==="oppo"){
      qrDone=true;
      showOppoQrCaptcha(r.captchaDomain,r.captchaAppId,r.msg,r.tip);
      return;
    }else if(r.status==="need_verify"&&ch==="oppo"){
      qrDone=true;
      openOppoVerifyOverlay(r.verifyUrl,r.verifyOrigin,r.msg,r.tip);
      return;
    }else if(r.status==="scanned"){
      document.getElementById("qrStatus").textContent="已扫码，请在手机上确认...";
    }else if(r.status==="expired"||r.status==="error"){
      qrDone=true;
      document.getElementById("qrStatus").textContent=r.msg||"登录失败或已过期";return;
    }
    pollTimer=setTimeout(pollLoop,(ch==="myapp"||ch==="myapp_qq")?1200:(isLong?600:1800));
  }catch(e){
    if(activeQrCh===ch&&pollSeq===seq&&!qrDone)pollTimer=setTimeout(pollLoop,2000);
  }finally{
    if(tm)clearTimeout(tm);
    if(pollSeq===seq){polling=false;pollAbort=null;pollStartedAt=0;}
  }
}
function resumeQrPoll(){
  if(!activeQrCh||qrDone||document.hidden)return;
  const now=Date.now();if(now-lastResumeAt<300)return;lastResumeAt=now;
  const isLong=activeQrCh==="huawei"||activeQrCh==="honor_sdk";
  if(polling&&isLong&&pollStartedAt&&now-pollStartedAt<12000)return;
  if(pollTimer){clearTimeout(pollTimer);pollTimer=null;}
  if(pollAbort){try{pollAbort.abort();}catch(_){}pollAbort=null;}
  polling=false;pollStartedAt=0;pollLoop();
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)resumeQrPoll();});
window.addEventListener("pageshow",resumeQrPoll);
window.addEventListener("focus",resumeQrPoll);
async function confirmQrGrant(){
  if(!activeQrCh)return;
  const ch=activeQrCh,gb=document.getElementById("qrGrantBtn");
  gb.disabled=true;
  document.getElementById("qrStatus").textContent="正在授权登录...";
  try{
    const r=await api("qr/poll?ch="+encodeURIComponent(ch)+"&confirm=1");
    if(activeQrCh!==ch)return;
    if(r.status==="ok"){
      curSelCh=ch;clearVerifyChannel(ch);
      gb.style.display="none";
      document.getElementById("qrStatus").textContent="登录成功："+(r.nick||"");
      toast("登录成功，请重新登录 "+curGameName);setTimeout(()=>{closeQr();refresh();},900);return;
    }
    gb.style.display="none";
    document.getElementById("qrStatus").textContent=r.msg||"授权失败";
  }catch(e){
    gb.disabled=false;
    document.getElementById("qrStatus").textContent="请求异常："+e;
  }
}
let oppoDxPromise=null,oppoStepBusy=false,oppoVerifyOv=null,oppoVerifyPort=null,oppoVerifyMsgFn=null;
function hideOppoQrCaptcha(){
  const cb=document.getElementById("qrCapBox");
  if(cb){cb.style.display="none";cb.innerHTML="";}
}
function closeOppoVerifyOverlay(){
  if(oppoVerifyMsgFn){window.removeEventListener("message",oppoVerifyMsgFn);oppoVerifyMsgFn=null;}
  if(oppoVerifyPort){try{oppoVerifyPort.onmessage=null;oppoVerifyPort.close();}catch(_){}oppoVerifyPort=null;}
  if(oppoVerifyOv&&oppoVerifyOv.parentNode){oppoVerifyOv.parentNode.removeChild(oppoVerifyOv);}
  oppoVerifyOv=null;
}
function loadOppoDxSdk(domain){
  if(window._dx&&typeof window._dx.Captcha==="function")return Promise.resolve();
  if(oppoDxPromise)return oppoDxPromise;
  const d=(domain||"https://captcha-sec.heytapmobi.com").replace(/\\/+$/,"");
  oppoDxPromise=new Promise((resolve,reject)=>{
    const sc=document.createElement("script");
    sc.src=d+"/dx-captcha/index.js";
    sc.crossOrigin="anonymous";
    let settled=false;
    const t=setTimeout(()=>{if(!settled){settled=true;oppoDxPromise=null;reject(new Error("滑块组件加载超时"));}},12000);
    sc.onload=()=>{if(!settled){settled=true;clearTimeout(t);if(window._dx&&typeof window._dx.Captcha==="function")resolve();else{oppoDxPromise=null;reject(new Error("滑块组件初始化失败"));}}};
    sc.onerror=()=>{if(!settled){settled=true;clearTimeout(t);oppoDxPromise=null;reject(new Error("滑块组件加载失败"));}};
    document.body.appendChild(sc);
  });
  return oppoDxPromise;
}
async function showOppoQrCaptcha(domain,appId,msg,tip){
  if(activeQrCh!=="oppo")return;
  const d=(domain||"https://captcha-sec.heytapmobi.com").replace(/\\/+$/,"");
  const aid=appId||"4060aaa7cc8011b8664cb83cf655c3c0";
  const qb=document.getElementById("qrBox"),cb=document.getElementById("qrCapBox");
  if(qb)qb.style.display="none";
  if(cb){cb.style.display="block";cb.innerHTML='<div style="padding:48px 0;color:#6b7280;font-size:13px">正在加载 OPPO 安全滑块...</div>';}
  document.getElementById("qrStatus").textContent=msg||"OPPO 触发安全校验，请完成下方滑块验证";
  document.getElementById("qrTip").textContent=tip||"验证通过后将自动登录，无需重新扫码";
  try{
    await loadOppoDxSdk(d);
    if(activeQrCh!=="oppo")return;
    cb.innerHTML="";
    const host=document.createElement("div");
    cb.appendChild(host);
    window._dx.Captcha(host,{
      appId:aid,language:"zh_CN",width:Math.min(280,Math.max(220,(cb.clientWidth||300)-20)),
      isSaaS:false,apiServer:d,constIDServer:d+"/udid/c1",constID_js:d+"/dx-captcha/libs/const-id.js",
      ua_js:d+"/dx-captcha/libs/greenseer.js",publicPath:d+"/dx-captcha/",style:"embed",
      constID_options:{iframeUrl:false},
      success:function(token){
        const code=JSON.stringify({success:true,provider:"DINGXIANG",result:JSON.stringify({ret:0,ticket:String(token||"")})});
        submitOppoQrStep("captcha="+encodeURIComponent(code),"滑块已通过，正在完成 OPPO 登录...",{d,aid});
      },
      fail:function(){if(activeQrCh==="oppo")document.getElementById("qrStatus").textContent="滑块验证未通过，请重试";}
    });
  }catch(e){
    if(activeQrCh!=="oppo")return;
    hideOppoQrCaptcha();
    document.getElementById("qrStatus").textContent=(e&&e.message?e.message:"滑块加载失败")+"，请改用下方「网页登录」";
  }
}
function openOppoVerifyOverlay(verifyUrl,verifyOrigin,msg,tip){
  if(activeQrCh!=="oppo"||!verifyUrl)return;
  closeOppoVerifyOverlay();
  const origin=(verifyOrigin||"https://id.heytap.com").replace(/\\/+$/,"");
  const qb=document.getElementById("qrBox");if(qb)qb.style.display="none";
  document.getElementById("qrStatus").textContent=msg||"OPPO 触发二次安全校验，请在弹出的验证页中完成验证";
  document.getElementById("qrTip").textContent=tip||"验证通过后将自动登录，无需重新扫码";
  const ov=document.createElement("div");
  ov.style.cssText="position:fixed;inset:0;z-index:2147483647;background:#fff;display:flex;flex-direction:column;";
  const bar=document.createElement("div");
  bar.style.cssText="height:46px;padding:0 14px;background:#111827;color:#fff;display:flex;align-items:center;justify-content:space-between;font-size:14px;flex-shrink:0;";
  const title=document.createElement("span");title.textContent="OPPO 二次安全校验";
  const cancelBtn=document.createElement("button");cancelBtn.type="button";cancelBtn.textContent="取消";
  cancelBtn.style.cssText="background:rgba(255,255,255,.16);color:#fff;border:0;border-radius:8px;padding:6px 12px;font-size:13px;cursor:pointer;";
  cancelBtn.onclick=function(){closeOppoVerifyOverlay();if(activeQrCh==="oppo")document.getElementById("qrStatus").textContent="已取消二次安全校验，可重新扫码或改用「网页登录」";};
  bar.appendChild(title);bar.appendChild(cancelBtn);
  const fr=document.createElement("iframe");
  fr.style.cssText="flex:1;width:100%;border:0;background:#fff;";
  fr.setAttribute("allow","clipboard-read; clipboard-write");
  function bindChannel(){
    if(oppoVerifyMsgFn){window.removeEventListener("message",oppoVerifyMsgFn);oppoVerifyMsgFn=null;}
    if(oppoVerifyPort){try{oppoVerifyPort.onmessage=null;oppoVerifyPort.close();}catch(_){}oppoVerifyPort=null;}
    const mc=new MessageChannel();oppoVerifyPort=mc.port1;
    mc.port1.onmessage=function(ev){
      const d=ev&&ev.data;if(!d||typeof d!=="object")return;
      if(d.type==="validate_success"&&d.ticket){
        closeOppoVerifyOverlay();
        submitOppoQrStep("verifyTicket="+encodeURIComponent(String(d.ticket))+"&processToken="+encodeURIComponent(d.processToken?String(d.processToken):""),"二次验证已通过，正在完成 OPPO 登录...");
      }else if(d.type==="close"){
        closeOppoVerifyOverlay();
        if(activeQrCh==="oppo")document.getElementById("qrStatus").textContent="已取消二次安全校验，可重新扫码或改用「网页登录」";
      }
    };
    oppoVerifyMsgFn=function(ev){
      if(ev.origin!==origin)return;
      if(ev.data==="[MessageChannelDelegator-name]: identify$$channel_loaded$$"){
        if(fr.contentWindow){try{fr.contentWindow.postMessage("[MessageChannelDelegator-name]: identify$$message_channel_port_passed$$",origin,[mc.port2]);}catch(_){}}
        window.removeEventListener("message",oppoVerifyMsgFn);oppoVerifyMsgFn=null;
      }
    };
    window.addEventListener("message",oppoVerifyMsgFn);
  }
  bindChannel();
  let firstLoad=true;
  fr.addEventListener("load",function(){if(firstLoad){firstLoad=false;return;}bindChannel();});
  fr.src=verifyUrl;ov.appendChild(bar);ov.appendChild(fr);
  document.body.appendChild(ov);oppoVerifyOv=ov;
}
async function submitOppoQrStep(qs,busyMsg,capFb){
  if(activeQrCh!=="oppo"||oppoStepBusy)return;
  oppoStepBusy=true;
  document.getElementById("qrStatus").textContent=busyMsg;
  try{
    const r=await api("qr/poll?ch=oppo&"+qs);
    if(activeQrCh!=="oppo")return;
    oppoStepBusy=false;
    if(r.status==="ok"){
      hideOppoQrCaptcha();curSelCh="oppo";clearVerifyChannel("oppo");
      document.getElementById("qrStatus").textContent="登录成功："+(r.nick||"");
      toast("登录成功，请重新登录 "+curGameName);setTimeout(()=>{closeQr();refresh();},900);return;
    }
    if(r.status==="need_captcha"){showOppoQrCaptcha(r.captchaDomain||(capFb&&capFb.d),r.captchaAppId||(capFb&&capFb.aid),r.msg||"滑块校验未通过，请重试",r.tip);return;}
    if(r.status==="need_verify"){hideOppoQrCaptcha();openOppoVerifyOverlay(r.verifyUrl,r.verifyOrigin,r.msg,r.tip);return;}
    hideOppoQrCaptcha();
    document.getElementById("qrStatus").textContent=r.msg||"OPPO 登录失败，请改用「网页登录」";
  }catch(e){
    oppoStepBusy=false;
    if(activeQrCh==="oppo")document.getElementById("qrStatus").textContent="提交验证异常："+e;
  }
}
function closeQr(){activeQrCh=null;qrDone=true;pollSeq++;polling=false;pollStartedAt=0;oppoStepBusy=false;hideOppoQrCaptcha();closeOppoVerifyOverlay();if(pollTimer){clearTimeout(pollTimer);pollTimer=null;}if(pollAbort){try{pollAbort.abort();}catch(_){}pollAbort=null;}if(qrStartAbort){try{qrStartAbort.abort();}catch(_){}qrStartAbort=null;}document.getElementById("qrModal").classList.remove("open");}
let ucCdTimer=null,activeSmsCh="uc_platform",activeSmsName="九游";
let ucRecheckOv=null,ucRecheckPollTimer=null,ucRecheckMsgFn=null;
let m233Cap=null,m233CapBusy=false,m233CapTimer=null,m233Drag=null;
function m233SetSlider(frac){
  const f=Math.max(0,Math.min(1,Number(frac)||0));
  const track=document.getElementById("m233CapTrack"),thumb=document.getElementById("m233CapThumb"),fill=document.getElementById("m233CapFill"),piece=document.getElementById("m233CapPiece"),hint=document.getElementById("m233CapHint");
  if(!track||!thumb||!piece)return;
  const maxThumb=Math.max(1,track.clientWidth-thumb.offsetWidth-4);
  const px=f*maxThumb;
  thumb.style.left=(px+2).toFixed(1)+"px";
  if(fill)fill.style.width=(px+thumb.offsetWidth/2+2).toFixed(1)+"px";
  if(hint)hint.style.opacity=f>0.03?"0":"1";
  if(m233Cap){
    const maxPct=Math.max(0,1-m233Cap.pieceWidth/m233Cap.bgWidth)*100;
    piece.style.left=(f*maxPct).toFixed(3)+"%";
    m233Cap.frac=f;
  }
}
function m233HideCaptcha(){
  if(m233CapTimer){clearTimeout(m233CapTimer);m233CapTimer=null;}
  m233Drag=null;m233Cap=null;m233CapBusy=false;
  const box=document.getElementById("m233CapBox"),thumb=document.getElementById("m233CapThumb");
  if(box)box.style.display="none";
  if(thumb)thumb.classList.remove("busy");
  m233SetSlider(0);
}
function ucStartCountdown(len){
  const btn=document.getElementById("ucSendBtn"),st=document.getElementById("ucStatus"),ci=document.getElementById("ucCode");
  if(ci&&len)ci.maxLength=len;
  st.textContent="验证码已发送，请查收短信";
  btn.disabled=true;let sec=60;btn.textContent=sec+"s";
  if(ucCdTimer)clearInterval(ucCdTimer);
  ucCdTimer=setInterval(()=>{sec--;if(sec<=0){clearInterval(ucCdTimer);ucCdTimer=null;btn.disabled=false;btn.textContent="重新发送";}else btn.textContent=sec+"s";},1000);
}
async function m233ReloadCaptcha(){
  if(activeSmsCh!=="m233")return;
  const box=document.getElementById("m233CapBox"),bg=document.getElementById("m233CapBg"),piece=document.getElementById("m233CapPiece"),tip=document.getElementById("m233CapTip"),st=document.getElementById("ucStatus"),btn=document.getElementById("ucSendBtn");
  if(!box||!bg||!piece)return;
  m233HideCaptcha();
  st.textContent="正在获取滑块验证码...";
  try{
    const r=await api("m233/captcha/create",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({game:curGame})});
    if(activeSmsCh!=="m233")return;
    if(!r.ok){st.textContent=r.error||"获取滑块验证码失败";if(btn)btn.disabled=false;return;}
    const bgW=Number(r.bgWidth)||310,pieceW=Number(r.pieceWidth)||47;
    m233Cap={token:r.token,bgWidth:bgW,pieceWidth:pieceW,frac:0};
    bg.src=r.bg;piece.src=r.piece;
    piece.style.width=((pieceW/bgW)*100).toFixed(4)+"%";
    box.style.display="block";
    m233SetSlider(0);
    if(tip)tip.textContent="向右拖动滑块完成拼图";
    st.textContent="请完成滑块验证，通过后自动发送短信";
  }catch(e){st.textContent="请求异常："+e;if(btn)btn.disabled=false;}
}
async function m233SubmitCaptcha(){
  if(!m233Cap||m233CapBusy)return;
  const st=document.getElementById("ucStatus"),tip=document.getElementById("m233CapTip"),thumb=document.getElementById("m233CapThumb"),btn=document.getElementById("ucSendBtn");
  const phone=document.getElementById("ucPhone").value.trim();
  const x=Math.round((m233Cap.bgWidth-m233Cap.pieceWidth)*(m233Cap.frac||0)*10)/10;
  if(x<5){m233SetSlider(0);return;}
  if(!/^1[0-9]{10}$/.test(phone)){m233HideCaptcha();st.textContent="请输入正确的 11 位手机号";if(btn)btn.disabled=false;return;}
  const token=m233Cap.token;
  m233CapBusy=true;if(thumb)thumb.classList.add("busy");
  st.textContent="正在验证滑块...";
  try{
    const v=await api("m233/captcha/verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({game:curGame,token:token,x:x})});
    if(activeSmsCh!=="m233")return;
    if(!v.ok){
      if(tip)tip.textContent=v.error||"验证失败，请重试";
      st.textContent="验证未通过，正在刷新滑块...";
      m233CapBusy=false;if(thumb)thumb.classList.remove("busy");
      m233CapTimer=setTimeout(m233ReloadCaptcha,550);
      return;
    }
    m233HideCaptcha();
    st.textContent="验证通过，正在发送短信...";
    const r=await api("m233/send_sms",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({game:curGame,mobile:phone,verificationToken:v.verificationToken})});
    if(r.ok){ucStartCountdown(r.length);return;}
    if(r.needCaptcha){await m233ReloadCaptcha();return;}
    st.textContent=r.error||"发送失败";if(btn)btn.disabled=false;
  }catch(e){m233CapBusy=false;if(thumb)thumb.classList.remove("busy");st.textContent="请求异常："+e;if(btn)btn.disabled=false;}
}
function openUc(ch,name){
  m233HideCaptcha();
  activeSmsCh=ch||"uc_platform";
  activeSmsName=name||"九游";
  document.getElementById("ucTitle").textContent=activeSmsName+"短信登录";
  document.getElementById("ucCc").style.display=activeSmsCh==="uc_platform"?"":"none";
  document.getElementById("ucStatus").textContent="";
  document.getElementById("ucCode").value="";
  document.getElementById("ucModal").classList.add("open");
}
function closeUcRecheckOverlay(){
  if(ucRecheckPollTimer){clearInterval(ucRecheckPollTimer);ucRecheckPollTimer=null;}
  if(ucRecheckMsgFn){window.removeEventListener("message",ucRecheckMsgFn);ucRecheckMsgFn=null;}
  if(ucRecheckOv){try{ucRecheckOv.remove();}catch(_){}ucRecheckOv=null;}
}
function openUcRecheckOverlay(action,r){
  if(!r||!r.authUrl)return;
  closeUcRecheckOverlay();
  const rid=String(r.rid||"");
  const stEl=document.getElementById("ucStatus"),sendBtn=document.getElementById("ucSendBtn");
  if(stEl)stEl.textContent="触发九游安全验证，请在弹出的页面中完成验证...";
  let done=false;
  function finish(code){
    if(done||!code)return;
    done=true;
    closeUcRecheckOverlay();
    if(stEl)stEl.textContent="安全验证已通过，正在继续...";
    if(action==="send_sms")ucSend(code);
    else ucSubmit(code);
  }
  const ov=document.createElement("div");
  ov.style.cssText="position:fixed;inset:0;z-index:2147483647;background:#fff;display:flex;flex-direction:column;";
  const bar=document.createElement("div");
  bar.style.cssText="height:46px;padding:0 12px;background:#111827;color:#fff;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;flex-shrink:0;";
  const title=document.createElement("span");title.textContent="九游安全验证";
  const right=document.createElement("div");right.style.cssText="display:flex;gap:8px;";
  const extBtn=document.createElement("button");extBtn.type="button";extBtn.textContent="新窗口打开";
  extBtn.style.cssText="background:#2563eb;color:#fff;border:0;border-radius:8px;padding:6px 10px;font-size:12px;cursor:pointer;";
  extBtn.onclick=function(){window.open(r.authUrl,"_blank");};
  const cancelBtn=document.createElement("button");cancelBtn.type="button";cancelBtn.textContent="取消";
  cancelBtn.style.cssText="background:rgba(255,255,255,.16);color:#fff;border:0;border-radius:8px;padding:6px 10px;font-size:12px;cursor:pointer;";
  cancelBtn.onclick=function(){
    done=true;closeUcRecheckOverlay();
    if(stEl)stEl.textContent="已取消九游安全验证";
    if(action==="send_sms"&&sendBtn)sendBtn.disabled=false;
  };
  right.appendChild(extBtn);right.appendChild(cancelBtn);
  bar.appendChild(title);bar.appendChild(right);
  const tip=document.createElement("div");
  tip.style.cssText="padding:6px 12px;background:#eff6ff;color:#1e40af;font-size:12px;text-align:center;flex-shrink:0;";
  tip.textContent="如验证页未显示或点击无响应，请点右上角「新窗口打开」完成验证后切回本页";
  const fr=document.createElement("iframe");
  fr.style.cssText="flex:1;width:100%;border:0;background:#fff;";
  fr.setAttribute("allow","clipboard-read; clipboard-write");
  fr.src=r.authUrl;
  ov.appendChild(bar);ov.appendChild(tip);ov.appendChild(fr);
  document.body.appendChild(ov);ucRecheckOv=ov;
  ucRecheckMsgFn=function(ev){
    const d=ev&&ev.data;
    if(d&&d.type==="uc_recheck_ok"&&d.authCode&&(!rid||!d.rid||String(d.rid)===rid)){
      finish(String(d.authCode));
    }
  };
  window.addEventListener("message",ucRecheckMsgFn);
  if(rid){
    ucRecheckPollTimer=setInterval(async()=>{
      if(done)return;
      try{
        const p=await api("uc/recheck_poll?rid="+encodeURIComponent(rid));
        if(p&&p.done&&p.authCode)finish(String(p.authCode));
      }catch(_){}
    },600);
  }
}
function closeUc(){
  if(ucCdTimer){clearInterval(ucCdTimer);ucCdTimer=null;}
  closeUcRecheckOverlay();
  m233HideCaptcha();
  document.getElementById("ucSendBtn").disabled=false;
  document.getElementById("ucSendBtn").textContent="发送验证码";
  document.getElementById("ucModal").classList.remove("open");
}
async function ucSend(authCode){
  const ac=typeof authCode==="string"?authCode.trim():"";
  const phone=document.getElementById("ucPhone").value.trim();
  const cc=document.getElementById("ucCc").value.trim()||"86";
  if(!phone){document.getElementById("ucStatus").textContent="请输入手机号";return;}
  if(activeSmsCh==="m233"&&!/^1[0-9]{10}$/.test(phone)){document.getElementById("ucStatus").textContent="请输入正确的 11 位手机号";return;}
  const btn=document.getElementById("ucSendBtn");
  btn.disabled=true;document.getElementById("ucStatus").textContent=ac?"验证通过，正在发送验证码...":"正在发送验证码...";
  if(activeSmsCh==="m233")m233HideCaptcha();
  try{
    const ep=activeSmsCh==="m233"?"m233/send_sms":"uc/send_sms";
    const body={game:curGame,mobile:phone,countryCode:cc};
    if(ac)body.authCode=ac;
    const r=await api(ep,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if(activeSmsCh==="m233"&&r.needCaptcha){await m233ReloadCaptcha();return;}
    if(activeSmsCh==="uc_platform"&&r.needRecheck&&r.authUrl){openUcRecheckOverlay("send_sms",r);return;}
    if(!r.ok){document.getElementById("ucStatus").textContent=r.error||"发送失败";btn.disabled=false;return;}
    ucStartCountdown(r.length);
  }catch(e){document.getElementById("ucStatus").textContent="请求异常："+e;btn.disabled=false;}
}
async function ucSubmit(authCode){
  const ac=typeof authCode==="string"?authCode.trim():"";
  const phone=document.getElementById("ucPhone").value.trim();
  const cc=document.getElementById("ucCc").value.trim()||"86";
  const code=document.getElementById("ucCode").value.trim();
  if(!phone||!code){document.getElementById("ucStatus").textContent="请输入手机号和验证码";return;}
  if(activeSmsCh==="m233"&&!/^1[0-9]{10}$/.test(phone)){document.getElementById("ucStatus").textContent="请输入正确的 11 位手机号";return;}
  document.getElementById("ucStatus").textContent=ac?"验证通过，正在登录...":"正在登录...";
  try{
    const ep=activeSmsCh==="m233"?"m233/login":"uc/login";
    const body={game:curGame,mobile:phone,countryCode:cc,smsCode:code};
    if(ac)body.authCode=ac;
    const r=await api(ep,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if(activeSmsCh==="uc_platform"&&r.needRecheck&&r.authUrl){openUcRecheckOverlay("login",r);return;}
    if(!r.ok){document.getElementById("ucStatus").textContent=r.error||"登录失败";return;}
    curSelCh=activeSmsCh;clearVerifyChannel(activeSmsCh);
    document.getElementById("ucStatus").textContent="登录成功："+(r.nick||"");
    toast(activeSmsName+"登录成功，请重新登录 "+curGameName);setTimeout(()=>{closeUc();refresh();},800);
  }catch(e){document.getElementById("ucStatus").textContent="请求异常："+e;}
}
(function(){
  const thumb=document.getElementById("m233CapThumb"),track=document.getElementById("m233CapTrack");
  if(!thumb||!track)return;
  const startDrag=e=>{
    if(!m233Cap||m233CapBusy)return;
    const x=e.touches?e.touches[0].clientX:e.clientX;
    m233Drag={startX:x,startFrac:m233Cap.frac||0};
    if(e.cancelable)e.preventDefault();
  };
  const moveDrag=e=>{
    if(!m233Drag||!m233Cap||m233CapBusy)return;
    const x=e.touches?e.touches[0].clientX:e.clientX;
    const maxThumb=Math.max(1,track.clientWidth-thumb.offsetWidth-4);
    m233SetSlider(m233Drag.startFrac+(x-m233Drag.startX)/maxThumb);
    if(e.cancelable)e.preventDefault();
  };
  const endDrag=()=>{if(!m233Drag)return;m233Drag=null;m233SubmitCaptcha();};
  thumb.addEventListener("pointerdown",startDrag);
  window.addEventListener("pointermove",moveDrag);
  window.addEventListener("pointerup",endDrag);
  window.addEventListener("pointercancel",endDrag);
  const ph=document.getElementById("ucPhone");
  if(ph)ph.addEventListener("input",()=>{if(activeSmsCh==="m233"&&m233Cap&&!ucCdTimer){const b=document.getElementById("ucSendBtn");if(b)b.disabled=false;}});
})();
let lastUpdateInfo=null,checkingUpdate=false,updateReqPromise=null;
function fetchUpdateApi(force){
  if(!force&&updateReqPromise)return updateReqPromise;
  let ctrl=null,tm=null;
  if(typeof AbortController!=="undefined"){
    ctrl=new AbortController();
    tm=setTimeout(()=>{try{ctrl.abort();}catch(_){}},8000);
  }
  const p=api(force?"check_update?force=1":"check_update",ctrl?{signal:ctrl.signal}:undefined).finally(()=>{
    if(tm)clearTimeout(tm);
    if(updateReqPromise===p)updateReqPromise=null;
  });
  updateReqPromise=p;
  return p;
}
async function checkUpdate(force){
  if(force&&checkingUpdate)return;
  const btn=force?document.getElementById("chkUpdBtn"):null;
  if(force){checkingUpdate=true;if(btn){btn.disabled=true;btn.textContent="检查中...";}toast("正在检查更新...");}
  try{
    const r=await fetchUpdateApi(Boolean(force));
    if(r&&r.ok){lastUpdateInfo=r;const mb=document.getElementById("clMirrorBtn");if(mb&&r.mirrorUrl)mb.href=r.mirrorUrl;}
    const el=document.getElementById("updBar");
    if(!r||!r.ok){if(force)toast("检查更新失败，请稍后重试");return;}
    if(!r.hasUpdate){
      if(el)el.style.display="none";
      if(force)toast(r.version?("已是最新版本 (v"+(r.currentVersion||r.version)+")"):"检查更新失败，请稍后重试");
      return;
    }
    if(!el)return;
    const tip=r.proxypinReimport
      ?"本次更新涉及抓包规则变更，ProxyPin 请重新下载并导入配置"
      :(r.configRequired
        ?"本次更新涉及规则变更，请在客户端内点击更新模块/插件"
        :(r.platform==="proxypin"?"请在 ProxyPin 中刷新脚本或重新导入配置":"请在客户端内点击更新模块/插件"));
    const desc=(r.summary?r.summary+" · ":"")+tip;
    el.innerHTML='<div class="upd-h"><span class="upd-t">发现新版本 v'+esc(r.version||r.notifyVersion)+'</span></div>'+
      '<div class="upd-d">'+esc(desc)+'</div>'+
      '<div class="upd-a"><button type="button" class="sm primary" id="updLogBtn">更新日志</button>'+
      (r.mirrorUrl?'<a class="btn sm ghost" href="'+esc(r.mirrorUrl)+'" target="_blank" rel="noopener noreferrer">镜像下载 ↗</a>':'')+
      '<a class="btn sm ghost" href="'+esc(r.url||"https://github.com/Naptila/netease-android")+'" target="_blank" rel="noopener noreferrer">GitHub ↗</a>'+
      '<button type="button" class="sm ghost" id="updDismissBtn">忽略</button></div>';
    el.style.display="block";
    const lb=document.getElementById("updLogBtn");
    if(lb)lb.addEventListener("click",()=>openChangelog());
    const db=document.getElementById("updDismissBtn");
    if(db)db.addEventListener("click",()=>{
      el.style.display="none";
      api("dismiss_update?v="+encodeURIComponent(r.notifyVersion||r.version||"")).catch(()=>{});
    });
    if(force){toast("发现新版本 v"+(r.version||r.notifyVersion));el.scrollIntoView({behavior:"smooth",block:"nearest"});}
  }catch(_){if(force)toast("检查更新失败，请稍后重试");}
  finally{if(force){checkingUpdate=false;if(btn){btn.disabled=false;btn.textContent="检查更新";}}}
}
function renderUpdateNotes(r){
  const ver=r&&(r.version||r.notifyVersion||r.currentVersion)||"";
  const items=r&&Array.isArray(r.changelog)&&r.changelog.length?r.changelog:(r&&r.summary?[r.summary]:[]);
  if(!items.length)return '<div class="cl-empty">暂未获取到当前版本更新日志</div>';
  let out=ver?'<h3>v'+esc(ver)+' 更新内容</h3>':'';
  out+='<ul>'+items.map(it=>'<li>'+esc(it)+'</li>').join("")+'</ul>';
  if(r&&r.configRequired){
    const hint=r.proxypinReimport
      ?"注意：本次更新涉及抓包规则变更，ProxyPin 请重新下载并导入配置。"
      :"注意：本次更新涉及规则变更，请在客户端内点击更新模块/插件。";
    out+='<p style="margin:8px 0 2px;color:#b45309;font-weight:600">'+esc(hint)+'</p>';
  }
  return out;
}
async function openChangelog(){
  const modal=document.getElementById("clModal"),body=document.getElementById("clBody");
  if(!modal||!body)return;
  modal.classList.add("open");
  if(lastUpdateInfo&&(lastUpdateInfo.version||lastUpdateInfo.summary||(Array.isArray(lastUpdateInfo.changelog)&&lastUpdateInfo.changelog.length))){
    body.innerHTML=renderUpdateNotes(lastUpdateInfo);
    return;
  }
  body.innerHTML='<div class="cl-empty">正在加载更新日志...</div>';
  try{
    const r=await (updateReqPromise||fetchUpdateApi(true));
    if(r&&r.ok){
      lastUpdateInfo=r;
      body.innerHTML=renderUpdateNotes(r);
    }else{
      body.innerHTML='<div class="cl-empty">暂无法获取更新日志，请稍后重试</div>';
    }
  }catch(e){
    body.innerHTML='<div class="cl-empty">加载超时或失败，请稍后重试</div>';
  }
}
function closeChangelog(){const m=document.getElementById("clModal");if(m)m.classList.remove("open");}
refresh().then(()=>checkUpdate());
</script></body></html>`;
    }

    async function handlePanel(subPath, qs) {
        const path = subPath || "";
        const q = parseQuery(qs || "");
        const state = loadState();
        const gid = resolveGameId(q.game || state.panelGame);
        if (q.game && getGame(q.game) && state.panelGame !== gid) {
            state.panelGame = gid;
            saveState(state);
        }
        const gs = getGameState(state, gid);

        if (path === "" || path === "/") {
            return htmlReply("HTTP/1.1 200 OK", renderPanelHtml());
        }
        if (path === "/start/4399com") return start4399Login(state, gid);
        if (path === "/start/nearme_vivo") {
            if (!getChannelCfg(gid, "nearme_vivo")) {
                return htmlReply("HTTP/1.1 200 OK", "<h3>当前游戏未配置 VIVO 渠道</h3><p><a href='" + PANEL_PATH + "?game=" + encodeURIComponent(gid) + "'>返回控制面板</a></p>");
            }
            state.panelGame = gid;
            state.redirectGame = gid;
            saveState(state);
            return redirectReply(CHANNEL_COMMON.vivo.loginUrl);
        }
        if (path === "/start/oppo") {
            if (!getChannelCfg(gid, "oppo")) {
                return htmlReply("HTTP/1.1 200 OK", "<h3>当前游戏未配置 OPPO 渠道</h3><p><a href='" + PANEL_PATH + "?game=" + encodeURIComponent(gid) + "'>返回控制面板</a></p>");
            }
            ensureOppoDevice(state, gid, "");
            state.panelGame = gid;
            state.redirectGame = gid;
            state.pendingOppoWeb = { gameId: gid, createdAt: Date.now() };
            saveState(state);
            return redirectReply(CHANNEL_COMMON.oppo.loginUrl);
        }
        if (path === "/start/kuaishou_new") {
            const cfg = getChannelCfg(gid, "kuaishou_new");
            if (!cfg) {
                return htmlReply("HTTP/1.1 200 OK", "<h3>当前游戏未配置快手渠道</h3><p><a href='" + PANEL_PATH + "?game=" + encodeURIComponent(gid) + "'>返回控制面板</a></p>");
            }
            state.panelGame = gid;
            state.redirectGame = gid;
            state.pendingKuaishou = { gameId: gid, createdAt: Date.now() };
            saveState(state);
            const forceKsLogin = Boolean(gs.devices && gs.devices.kuaishou_new) || getChannelBucket(gs, "kuaishou_new").list.length > 0;
            return redirectReply(kuaishouBuildLoginUrl(cfg, forceKsLogin));
        }
        const ksCbMatch = /^\/kuaishou\/callback(?:\/([a-z0-9_]+))?$/.exec(path);
        if (ksCbMatch) {
            const pk = isPlainObject(state.pendingKuaishou) ? state.pendingKuaishou : null;
            const targetGid = resolveGameId(ksCbMatch[1] || (pk && pk.gameId) || state.redirectGame || gid);
            const res = await handleKuaishouCallback(state, targetGid, q);
            if (res.ok) {
                return redirectReply(PANEL_BASE + "?game=" + encodeURIComponent(res.gameId) + "&msg=kuaishou_ok");
            }
            return htmlReply(
                "HTTP/1.1 200 OK",
                "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>快手授权</title></head>" +
                "<body style='font-family:-apple-system,sans-serif;padding:24px;line-height:1.6'><h3>快手授权未完成</h3><p>" + escapeXml(res.error || "授权失败") +
                "</p><p><a href='" + PANEL_PATH + "?game=" + encodeURIComponent(res.gameId) + "'>返回控制面板</a></p></body></html>"
            );
        }

        if (path === "/api/status") return jsonReply(200, summarizeState(state, gid));
        if (path === "/api/qr_remember") {
            const v = String(q.on || "").toLowerCase();
            state.qrRemember = v === "1" || v === "true";
            saveState(state);
            return jsonReply(200, { ok: true, qrRemember: state.qrRemember });
        }
        if (path === "/api/mode") {
            const id = String(q.id || "");
            if (getModesForGame(gid).some((m) => m.id === id)) {
                gs.activeMode = id;
                if ((id === "official" || id === "ios") && isPlainObject(state.pendingBridgeQr) && state.pendingBridgeQr.gameId === gid) {
                    state.pendingBridgeQr = null;
                }
                saveState(state);
                return jsonReply(200, { ok: true, gameId: gid, activeMode: id });
            }
            return jsonReply(400, { ok: false, error: "unknown_mode" });
        }
        if (path === "/api/account/select") {
            const ch = String(q.ch || "");
            const aid = String(q.aid || "");
            if (!getChannelCfg(gid, ch) || !selectChannelAccount(gs, ch, aid)) {
                return jsonReply(400, { ok: false, error: "account_not_found" });
            }
            gs.activeMode = ch;
            if (isPlainObject(state.pendingBridgeQr) && state.pendingBridgeQr.gameId === gid) {
                state.pendingBridgeQr = null;
            }
            saveState(state);
            return jsonReply(200, { ok: true, gameId: gid, activeMode: ch, activeAccountId: aid });
        }
        if (path === "/api/check_update") {
            return jsonReply(200, await checkScriptUpdate(state, q.force === "1"));
        }
        if (path === "/api/dismiss_update") {
            const v = String(q.v || "").trim();
            if (v) state.dismissedNotifyVersion = v;
            state.lastSeenVersion = SCRIPT_VERSION;
            saveState(state);
            return jsonReply(200, { ok: true, dismissedNotifyVersion: state.dismissedNotifyVersion });
        }
        if (path === "/api/verify") {
            return jsonReply(200, await verifyChannelSession(state, gid, q.ch));
        }
        if (path === "/api/account/remove") {
            const ch = String(q.ch || "");
            const aid = String(q.aid || "");
            const res = removeChannelAccount(gs, ch, aid);
            if (!res.removed) return jsonReply(400, { ok: false, error: "account_not_found" });
            if (res.remaining === 0) {
                delete gs.pendingQr[ch];
                if (gs.activeMode === ch) gs.activeMode = "ios";
            }
            if (isPlainObject(state.pendingBridgeQr) && state.pendingBridgeQr.gameId === gid && state.pendingBridgeQr.mode === ch) {
                state.pendingBridgeQr = null;
            }
            saveState(state);
            return jsonReply(200, { ok: true, gameId: gid, remaining: res.remaining, activeMode: gs.activeMode, activeAccountId: res.activeId });
        }
        if (path === "/api/clear") {
            const id = String(q.id || "");
            clearChannelCreds(gs, id);
            delete gs.pendingQr[id];
            if (gs.activeMode === id) gs.activeMode = "ios";
            if (isPlainObject(state.pendingBridgeQr) && state.pendingBridgeQr.gameId === gid && state.pendingBridgeQr.mode === id) {
                state.pendingBridgeQr = null;
            }
            saveState(state);
            return jsonReply(200, { ok: true, gameId: gid });
        }
        if (path === "/api/vivo_sub") {
            const cfg = getChannelCfg(gid, "nearme_vivo");
            const c = getChannelCred(gs, "nearme_vivo");
            const sub = String(q.sub || "");
            if (!cfg || !c || !sub) return jsonReply(400, { ok: false });
            const found = (c.subAccounts || []).find((s) => s.subOpenId === sub);
            if (!found) return jsonReply(400, { ok: false });
            const cred = Object.assign({}, c);
            cred.subOpenId = found.subOpenId;
            const prefix = String(cred.nick || "").split("-")[0];
            cred.nick = (prefix ? prefix + "-" : "") + found.nickName;
            const useRes = await vivoUseSubAccount(cfg, cred.cookies || {}, found.subOpenId);
            if (useRes.ok) { cred.openToken = useRes.openToken; cred.cookies = useRes.cookies; }
            saveChannelCred(gs, "nearme_vivo", cred);
            saveState(state);
            return jsonReply(200, { ok: true });
        }
        if (path === "/api/uc_sub") {
            try {
                return jsonReply(200, await ucSwitchSubAccount(state, gid, String(q.sub || "")));
            } catch (err) {
                return jsonReply(200, { ok: false, error: formatErr(err) });
            }
        }
        if (path === "/api/oppo_sub") {
            const cfg = getChannelCfg(gid, "oppo");
            const c = getChannelCred(gs, "oppo");
            const sub = String(q.sub || "");
            if (!cfg || !c || !sub) return jsonReply(400, { ok: false });
            const found = (c.subAccounts || []).find((s) => s.subOpenId === sub);
            if (!found) return jsonReply(400, { ok: false });
            const cred = Object.assign({}, c);
            cred.chosenAccountId = found.subOpenId;
            cred.nick = found.nickName;
            cred.updatedAt = Date.now();
            saveChannelCred(gs, "oppo", cred);
            saveState(state);
            return jsonReply(200, { ok: true });
        }
        if (path === "/api/qr/start") {
            const ch = String(q.ch || "");
            try {
                if (ch === "bilibili_sdk") return jsonReply(200, await startBiliQr(state, gid));
                if (ch === "huawei") return jsonReply(200, await startHuaweiQr(state, gid));
                if (ch === "honor_sdk") return jsonReply(200, await startHonorQr(state, gid));
                if (ch === "myapp") return jsonReply(200, await startMyAppQr(state, gid));
                if (ch === "myapp_qq") return jsonReply(200, await startMyAppQqQr(state, gid));
                if (ch === "nearme_vivo") return jsonReply(200, await startVivoQr(state, gid));
                if (ch === "oppo") return jsonReply(200, await startOppoQr(state, gid));
                return jsonReply(400, { ok: false, error: "unsupported_qr_channel" });
            } catch (err) {
                return jsonReply(200, { ok: false, error: formatErr(err) });
            }
        }
        if (path === "/api/qr/poll") {
            const ch = String(q.ch || "");
            try {
                if (ch === "bilibili_sdk") return jsonReply(200, await pollBiliQr(state, gid));
                if (ch === "huawei") return jsonReply(200, await pollHuaweiQr(state, gid));
                if (ch === "honor_sdk") return jsonReply(200, await pollHonorQr(state, gid, q.confirm === "1"));
                if (ch === "myapp") return jsonReply(200, await pollMyAppQr(state, gid));
                if (ch === "myapp_qq") return jsonReply(200, await pollMyAppQqQr(state, gid));
                if (ch === "nearme_vivo") return jsonReply(200, await pollVivoQr(state, gid));
                if (ch === "oppo") return jsonReply(200, await pollOppoQr(state, gid, q.captcha, q.verifyTicket, q.processToken));
                return jsonReply(400, { status: "error", msg: "unsupported_qr_channel" });
            } catch (err) {
                return jsonReply(200, { status: "error", msg: formatErr(err) });
            }
        }
        if (path === "/api/uc/recheck_poll") {
            const pr = isPlainObject(state.pendingUcRecheck) ? state.pendingUcRecheck : null;
            const reqRid = String(q.rid || "");
            if (pr && pr.authCode && (!reqRid || !pr.rid || pr.rid === reqRid) && Date.now() - Number(pr.createdAt || 0) < 900000) {
                const ac = String(pr.authCode);
                state.pendingUcRecheck = null;
                saveState(state);
                return jsonReply(200, { ok: true, done: true, authCode: ac });
            }
            return jsonReply(200, { ok: true, done: false });
        }
        if (path === "/api/uc/send_sms") {
            try {
                const body = JSON.parse($request.body || "{}");
                const targetGid = resolveGameId(body.game || gid);
                return jsonReply(200, await ucSendSms(state, targetGid, body.mobile, body.countryCode, body.authCode));
            } catch (err) {
                return jsonReply(200, { ok: false, error: formatErr(err) });
            }
        }
        if (path === "/api/uc/login") {
            try {
                const body = JSON.parse($request.body || "{}");
                const targetGid = resolveGameId(body.game || gid);
                return jsonReply(200, await ucLoginBySms(state, targetGid, body.mobile, body.smsCode, body.countryCode, body.authCode));
            } catch (err) {
                return jsonReply(200, { ok: false, error: formatErr(err) });
            }
        }
        if (path === "/api/m233/captcha/create") {
            try {
                const body = JSON.parse($request.body || "{}");
                const targetGid = resolveGameId(body.game || gid);
                return jsonReply(200, await m233CaptchaCreate(state, targetGid));
            } catch (err) {
                return jsonReply(200, { ok: false, error: formatErr(err) });
            }
        }
        if (path === "/api/m233/captcha/verify") {
            try {
                const body = JSON.parse($request.body || "{}");
                const targetGid = resolveGameId(body.game || gid);
                return jsonReply(200, await m233CaptchaVerify(state, targetGid, body.token, body.x));
            } catch (err) {
                return jsonReply(200, { ok: false, error: formatErr(err) });
            }
        }
        if (path === "/api/m233/send_sms") {
            try {
                const body = JSON.parse($request.body || "{}");
                const targetGid = resolveGameId(body.game || gid);
                return jsonReply(200, await m233AppSendSms(state, targetGid, body.mobile, body.verificationToken));
            } catch (err) {
                return jsonReply(200, { ok: false, error: formatErr(err) });
            }
        }
        if (path === "/api/m233/login") {
            try {
                const body = JSON.parse($request.body || "{}");
                const targetGid = resolveGameId(body.game || gid);
                return jsonReply(200, await m233AppLoginBySms(state, targetGid, body.mobile, body.smsCode));
            } catch (err) {
                return jsonReply(200, { ok: false, error: formatErr(err) });
            }
        }

        return htmlReply("HTTP/1.1 404 Not Found", "<h3>Not Found</h3>");
    }

    // ── Two-Stage Router (Shadowrocket http-request / http-response) ──

    async function handleRequest() {
        if (typeof $request !== "object" || !$request) return doneOnce({});
        if (getHeader($request.headers, "X-Netease-Bypass") === "1") return doneOnce({});
        const url = String($request.url || "");

        const ucRecheckMatch = UC_RECHECK_CB_RE.exec(url);
        if (ucRecheckMatch) {
            const q = parseQuery(ucRecheckMatch[1] || "");
            const ac = String(q.auth_code || q.authCode || q.token || q.st || q.code || "").trim();
            const state = loadState();
            const pr = isPlainObject(state.pendingUcRecheck) ? state.pendingUcRecheck : null;
            const cbRid = (pr && pr.rid) || "";
            if (ac) {
                state.pendingUcRecheck = Object.assign(pr || {}, {
                    authCode: ac,
                    createdAt: Date.now(),
                });
                saveState(state);
                log("uc recheck_cb", "mikasa codeLen=" + ac.length);
            }
            return htmlReply("HTTP/1.1 200 OK", renderUcRecheckCallbackHtml(cbRid, ac));
        }

        const panelMatch = PANEL_RE.exec(url);
        if (panelMatch) return handlePanel(panelMatch[1] || "", panelMatch[2] || "");

        const oppoBridgeMatch = OPPO_BRIDGE_RE.exec(url);
        if (oppoBridgeMatch) return handleOppoBridgeRequest(oppoBridgeMatch[1] || "");

        if (OPPO_WEB_RE.test(url)) return handleOppoWebRequest(url);


        if (MPAY_CREATE_LOGIN_RE.test(url)) return handleMpayCreateLoginRequest();
        if (MPAY_EXCHANGE_TOKEN_RE.test(url)) return handleMpayExchangeTokenRequest();

        const mpayUsersMatch = MPAY_USERS_API_RE.exec(url);
        if (mpayUsersMatch) return handleMpayUsersApiRequest(mpayUsersMatch[1] || "", mpayUsersMatch[2] || "");

        const mpayGameUserMatch = MPAY_GAME_USER_RE.exec(url);
        if (mpayGameUserMatch) return handleMpayGameUserRequest(mpayGameUserMatch[1] || "", mpayGameUserMatch[2] || "", mpayGameUserMatch[3] || "");

        const sauthMatch = SAUTH_RE.exec(url);
        if (sauthMatch) return handleUniSauthRequest(sauthMatch);

        return doneOnce({});
    }

    async function handleResponse() {
        if (typeof $request !== "object" || !$request || typeof $response !== "object" || !$response) {
            return doneOnce({});
        }
        if (getHeader($request.headers, "X-Netease-Bypass") === "1") return doneOnce({});
        const url = String($request.url || "");

        const m4399Match = M4399_CB_RE.exec(url);
        if (m4399Match) return handle4399CallbackResponse(m4399Match[1] || "");

        const vivoMatch = VIVO_CB_RE.exec(url);
        if (vivoMatch) return handleVivoCallbackResponse(vivoMatch[1] || "");

        const oppoBridgeMatch = OPPO_BRIDGE_RE.exec(url);
        if (oppoBridgeMatch) return handleOppoBridgeResponse(oppoBridgeMatch[1] || "");

        if (OPPO_WEB_RE.test(url)) return handleOppoWebResponse(url);

        if (KUAISHOU_OAUTH_RE.test(url)) return handleKuaishouOauthResponse();

        const mpayLmMatch = MPAY_LOGIN_METHODS_RE.exec(url);
        if (mpayLmMatch) return handleMpayLoginMethodsResponse(mpayLmMatch[1] || "");

        const mpayCfgMatch = MPAY_CONFIG_RE.exec(url);
        if (mpayCfgMatch) return handleMpayConfigResponse(mpayCfgMatch[1] || "");

        if (MPAY_CREATE_LOGIN_RE.test(url)) return handleMpayCreateLoginResponse();
        if (MPAY_QUERY_RE.test(url)) return handleMpayQrQueryResponse();
        if (MPAY_EXCHANGE_TOKEN_RE.test(url)) return handleMpayExchangeTokenResponse();

        const sauthMatch = SAUTH_RE.exec(url);
        if (sauthMatch) return handleUniSauthResponse(sauthMatch);

        return doneOnce({});
    }

    async function main() {
        if (typeof $response === "object" && $response !== null) {
            return handleResponse();
        }
        return handleRequest();
    }

    main().catch((err) => {
        const msg = formatErr(err);
        log("UNHANDLED", msg);
        const url = typeof $request === "object" && $request ? String($request.url || "") : "";
        if (!(typeof $response === "object" && $response !== null) && PANEL_RE.test(url)) {
            if (url.indexOf(PANEL_PATH + "/api/") !== -1) {
                return jsonReply(500, { ok: false, error: msg });
            }
            return htmlReply(200, "<h3>控制台请求异常</h3><pre>" + escapeXml(msg) + "</pre><p><a href='" + PANEL_PATH + "'>返回控制面板</a></p>");
        }
        doneOnce({});
    });
})();
