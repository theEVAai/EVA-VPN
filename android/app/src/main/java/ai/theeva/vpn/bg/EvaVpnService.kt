package ai.theeva.vpn.bg

import ai.theeva.vpn.MainActivity
import ai.theeva.vpn.R
import ai.theeva.vpn.core.ConfigBuilder
import ai.theeva.vpn.core.Interfaces
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.ui.Messages
import android.app.Notification as AndroidNotification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.ConnectionOwner
import io.nekohasekai.libbox.InterfaceUpdateListener
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.LocalDNSTransport
import io.nekohasekai.libbox.Notification as BoxNotification
import io.nekohasekai.libbox.OverrideOptions
import io.nekohasekai.libbox.PlatformInterface
import io.nekohasekai.libbox.SetupOptions
import io.nekohasekai.libbox.StringIterator
import io.nekohasekai.libbox.SystemProxyStatus
import io.nekohasekai.libbox.TunOptions
import io.nekohasekai.libbox.WIFIState
import io.nekohasekai.libbox.NetworkInterface as BoxNetworkInterface
import io.nekohasekai.libbox.NetworkInterfaceIterator
import java.io.File
import java.net.InetSocketAddress
import java.util.concurrent.Executors
import android.os.Handler
import android.os.Looper
import ai.theeva.vpn.core.Profile

/**
 * Туннель.
 *
 * Здесь сходятся три роли, и это не случайность, а требование библиотеки:
 *
 *   VpnService          — системная служба Android, она даёт файловый
 *                         дескриптор туннеля и умеет protect();
 *   PlatformInterface   — ядро спрашивает у нас всё, чего само про телефон
 *                         не знает: открыть туннель, какие есть сети,
 *                         защитить сокет от зацикливания;
 *   CommandServerHandler— ядро сообщает нам о своих событиях: остановиться,
 *                         перезагрузиться, записать в журнал.
 *
 * Ключевой момент, из-за которого туннель обычно не работает у тех, кто
 * делает это впервые: сокеты самого ядра нужно вывести из туннеля через
 * protect(). Иначе соединение с сервером уходит в туннель, который это
 * соединение и обслуживает, — и всё встаёт намертво.
 */
class EvaVpnService : VpnService(), PlatformInterface, CommandServerHandler {

    companion object {
        private const val TAG = "EvaVpn"
        private const val CHANNEL = "eva-vpn"
        private const val NOTIFICATION_ID = 1

        /** Имя файла журнала; его же читает экран «Журнал подключения». */
        const val LOG_NAME = "core.log"


        const val ACTION_START = "ai.theeva.vpn.START"
        const val ACTION_STOP = "ai.theeva.vpn.STOP"

        /**
         * Сменить ключ на ходу: выбор сервера на главном экране и обновление
         * подписки, в которой у текущего ключа сменился адрес. Это полный
         * перезапуск ядра тем же путём, что и обычное включение, — путь,
         * который уже проверен на телефоне, — а не reload внутри ядра.
         */
        const val ACTION_RESTART = "ai.theeva.vpn.RESTART"

        /** Состояние для окна: простое наблюдаемое поле без лишних зависимостей. */
        @Volatile
        var status: Status = Status.Stopped
            private set

        @Volatile
        var lastError: String? = null
            private set

        @Volatile var sessionId: Long = 0
            private set
        @Volatile var runningProfile: Profile? = null
            private set

        /**
         * Включён ли для нас системный «Постоянный VPN». Узнать это можно
         * только изнутри службы (VpnService.isAlwaysOn, Android 10+), поэтому
         * служба запоминает ответ при каждом запуске, а главный экран по нему
         * решает, предлагать ли включить.
         */
        @Volatile var alwaysOn: Boolean = false
            private set

        private val listeners = mutableSetOf<(Status, String?) -> Unit>()

        fun observe(listener: (Status, String?) -> Unit) {
            synchronized(listeners) { listeners.add(listener) }
            listener(status, lastError)
        }

        fun unobserve(listener: (Status, String?) -> Unit) {
            synchronized(listeners) { listeners.remove(listener) }
        }

        private fun setStatus(s: Status, error: String? = null) {
            status = s
            lastError = error
            val copy = synchronized(listeners) { listeners.toList() }
            copy.forEach { it(s, error) }
        }
    }

    enum class Status { Stopped, Starting, Started, Stopping }

    private var commandServer: CommandServer? = null
    private var tunFd: android.os.ParcelFileDescriptor? = null
    private var interfaceListener: InterfaceUpdateListener? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var wantsTunnel = false
    @Volatile private var destroyed = false

    /** Сети под туннелем; последняя в списке — самая свежая. */
    private val underlying = LinkedHashSet<Network>()

    /** Сколько раз система отказалась вывести сокет ядра из туннеля. */
    private var protectFailures = 0

    private val connectivity: ConnectivityManager
        get() = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    /* ------------------------------------------------------------------ */
    /* Жизненный цикл службы                                               */
    /* ------------------------------------------------------------------ */

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                wantsTunnel = false
                worker.execute { stopTunnel() }
                return START_NOT_STICKY
            }
            ACTION_RESTART -> {
                // туннель не поднят — менять нечего: новый ключ возьмётся
                // при следующем включении
                if (!wantsTunnel) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                worker.execute {
                    stopTunnel()
                    startTunnel()
                }
            }
            else -> {
                if (wantsTunnel && (status == Status.Started || status == Status.Starting)) return START_STICKY
                wantsTunnel = true
                createChannel()
                try {
                    startForegroundSafely(getString(R.string.status_starting))
                    worker.execute { startTunnel() }
                } catch (e: Exception) {
                    wantsTunnel = false
                    setStatus(Status.Stopped, e.message)
                    stopSelf()
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        destroyed = true
        wantsTunnel = false
        worker.execute { stopTunnel() }
        worker.shutdown()
        super.onDestroy()
    }

    /** Человек отключил VPN из системных настроек. */
    override fun onRevoke() {
        wantsTunnel = false
        worker.execute { stopTunnel() }
        super.onRevoke()
    }

    private fun startTunnel() {
        if (!wantsTunnel || destroyed) return
        if (status == Status.Started || status == Status.Starting) return
        sessionId++
        protectFailures = 0
        setStatus(Status.Starting)

        try {
            val store = Store(this)
            val profile = store.activeProfile()
                ?: throw IllegalStateException(getString(R.string.error_no_key))
            runningProfile = profile
            alwaysOn = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && isAlwaysOn

            // Рабочие каталоги ядра: кэш, временные файлы, состояние.
            val setup = SetupOptions()
            setup.basePath = filesDir.absolutePath
            setup.workingPath = File(filesDir, "work").also { it.mkdirs() }.absolutePath
            setup.tempPath = cacheDir.absolutePath
            // На Android стек горутин нужно поправлять — иначе падение в native.
            setup.fixAndroidStack = true
            Libbox.setup(setup)
            // redirectStderr ловит только аварийный дамп; обычный журнал
            // ядро пишет туда, куда указано в log.output — см. ниже
            Libbox.redirectStderr(File(filesDir, "crash.log").absolutePath)

            val logFile = File(filesDir, LOG_NAME)
            val config = ConfigBuilder.buildJson(
                profile,
                store.configOptions(logFile.absolutePath)
            )
            Libbox.checkConfig(config)

            val server = Libbox.newCommandServer(this, this)
            commandServer = server
            server.start()

            server.startOrReloadService(config, buildOverrides(store))

            if (!wantsTunnel || destroyed) {
                stopTunnel()
                return
            }

            setStatus(Status.Started)
            startForegroundSafely(getString(R.string.status_connected, profile.name))
        } catch (e: Exception) {
            Log.e(TAG, "запуск не удался", e)
            wantsTunnel = false
            stopTunnel(Messages.of(this, e))
        }
    }

    /**
     * Раздельное туннелирование. На Android оно задаётся списком пакетов
     * при запуске, а не правилами в конфигурации: путей к программам,
     * по которым мы различаем их на компьютере, здесь нет.
     */
    private fun buildOverrides(store: Store): OverrideOptions {
        val o = OverrideOptions()
        val apps = store.splitApps()
        if (apps.isNotEmpty()) {
            when (store.splitMode()) {
                Store.SPLIT_INCLUDE ->
                    // себя добавляем всегда: иначе приложение не достучится
                    // до сайта за ключом, находясь снаружи собственного туннеля
                    o.includePackage = StringArray(apps + packageName)
                Store.SPLIT_EXCLUDE ->
                    o.excludePackage = StringArray(apps - packageName)
                else -> {}
            }
        }
        return o
    }

    private fun stopTunnel(error: String? = null) {
        if (status == Status.Stopped && error == null && commandServer == null) return
        sessionId++
        runningProfile = null
        setStatus(Status.Stopping, error)

        try {
            commandServer?.closeService()
        } catch (e: Exception) {
            Log.w(TAG, "остановка ядра", e)
        }
        try {
            commandServer?.close()
        } catch (e: Exception) {
            Log.w(TAG, "закрытие командного сервера", e)
        }
        commandServer = null

        try {
            tunFd?.close()
        } catch (e: Exception) {
            Log.w(TAG, "закрытие дескриптора", e)
        }
        tunFd = null

        stopNetworkMonitor()

        setStatus(Status.Stopped, error)
        main.post {
            if (status == Status.Stopped && !wantsTunnel) {
                stopForegroundCompat()
                stopSelf()
            }
        }
    }

    /* ------------------------------------------------------------------ */
    /* PlatformInterface: что ядро спрашивает у телефона                   */
    /* ------------------------------------------------------------------ */

    /** Открыть туннель и вернуть дескриптор. Это сердце связки. */
    override fun openTun(options: TunOptions): Int {
        if (prepare(this) != null) error(getString(R.string.error_no_permission))

        val builder = Builder()
            .setSession("EVA VPN")
            .setMtu(options.mtu)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) builder.setMetered(false)

        val inet4 = options.inet4Address
        while (inet4.hasNext()) {
            val a = inet4.next()
            builder.addAddress(a.address(), a.prefix())
        }
        val inet6 = options.inet6Address
        while (inet6.hasNext()) {
            val a = inet6.next()
            builder.addAddress(a.address(), a.prefix())
        }

        if (options.autoRoute) {
            // Забираем весь трафик: 0.0.0.0/0 и ::/0.
            builder.addRoute("0.0.0.0", 0)
            if (Store(this).ipv6()) builder.addRoute("::", 0)

            val dns = try {
                options.dnsServerAddress?.value.orEmpty()
            } catch (e: Exception) {
                ""
            }
            if (dns.isNotEmpty()) builder.addDnsServer(dns)
        }

        // Списки приложений приходят из OverrideOptions и попадают сюда.
        val include = options.includePackage
        var hasAllowed = false
        while (include.hasNext()) {
            val pkg = include.next()
            try {
                builder.addAllowedApplication(pkg)
                hasAllowed = true
            } catch (e: Exception) {
                // приложение удалили — не повод не поднимать туннель
                Log.w(TAG, "нет такого приложения: $pkg")
            }
        }
        val exclude = options.excludePackage
        while (exclude.hasNext()) {
            val pkg = exclude.next()
            try {
                builder.addDisallowedApplication(pkg)
            } catch (e: Exception) {
                Log.w(TAG, "нет такого приложения: $pkg")
            }
        }

        // Себя из туннеля выводим: запросы самого приложения — к сайту за
        // ключом, к GitHub за обновлением — иначе идут через туннель,
        // который может быть не поднят или не работать. Тогда починить
        // приложение можно только через сломанный туннель.
        //
        // В режиме «только выбранные» этого не делаем: Android запрещает
        // смешивать списки разрешённых и запрещённых, а себя мы туда и так
        // вносим при сборке OverrideOptions.
        if (!hasAllowed) {
            try {
                builder.addDisallowedApplication(packageName)
            } catch (e: Exception) {
                Log.w(TAG, "не удалось исключить себя из туннеля", e)
            }
        }

        val pfd = builder.establish()
            ?: error(getString(R.string.error_tun_refused))
        tunFd = pfd
        return pfd.fd
    }

    /**
     * Вывести сокет ядра из туннеля.
     *
     * Без этого соединение до сервера уходит в туннель, который сам же
     * этим соединением и живёт. Трафик встаёт, а причина не видна в журнале.
     */
    override fun autoDetectInterfaceControl(fd: Int) {
        // Возвращаемое значение здесь игнорировать нельзя.
        //
        // protect() — единственное, что удерживает сокеты ядра снаружи
        // нашего же туннеля. Если он вернул false, соединение до сервера
        // уходит внутрь туннеля, который этим соединением и живёт: ничего
        // не падает, ничего не пишется в журнал, просто всё истекает по
        // времени. Ровно так выглядит «впн включён, а любой запрос висит».
        //
        // Поэтому превращаем молчание в громкую ошибку: ядро её запишет,
        // а мы покажем на главном экране.
        if (!protect(fd)) {
            protectFailures++
            if (protectFailures == 1) {
                Log.e(TAG, "система отказалась защитить сокет ядра")
                setStatus(status, getString(R.string.error_protect))
            }
            // это уходит в журнал ядра, где всё по-английски
            error("protect() failed: core socket stayed inside the tunnel")
        }
    }

    override fun usePlatformAutoDetectInterfaceControl(): Boolean = true

    override fun useProcFS(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q

    override fun findConnectionOwner(
        ipProtocol: Int,
        sourceAddress: String,
        sourcePort: Int,
        destinationAddress: String,
        destinationPort: Int
    ): ConnectionOwner {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) error("connection owner needs Android 10+")
        val uid = connectivity.getConnectionOwnerUid(
            ipProtocol,
            InetSocketAddress(sourceAddress, sourcePort),
            InetSocketAddress(destinationAddress, destinationPort)
        )
        if (uid == android.os.Process.INVALID_UID) error("connection owner not found")
        val names = packageManager.getPackagesForUid(uid)?.toList() ?: emptyList()
        val owner = ConnectionOwner()
        owner.userId = uid
        owner.userName = names.firstOrNull() ?: ""
        owner.setAndroidPackageNames(StringArray(names))
        return owner
    }

    override fun getInterfaces(): NetworkInterfaceIterator {
        val out = ArrayList<BoxNetworkInterface>()
        for (network in connectivity.allNetworks) {
            val caps = connectivity.getNetworkCapabilities(network) ?: continue
            // свой же туннель ядру в этом списке не нужен: выбрав его, оно
            // отправит соединение до сервера через сервер
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
            val link: LinkProperties = connectivity.getLinkProperties(network) ?: continue
            val name = link.interfaceName ?: continue

            val item = BoxNetworkInterface()
            item.name = name
            item.type = when {
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> Libbox.InterfaceTypeWIFI
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> Libbox.InterfaceTypeCellular
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> Libbox.InterfaceTypeEthernet
                else -> Libbox.InterfaceTypeOther
            }
            item.metered = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
            } else {
                connectivity.isActiveNetworkMetered
            }

            val jvmInterface = try {
                java.net.NetworkInterface.getByName(name)
            } catch (e: Exception) {
                null
            }
            item.index = jvmInterface?.index ?: -1
            item.mtu = try {
                jvmInterface?.mtu ?: 1500
            } catch (e: Exception) {
                1500
            }

            // Адреса собираем руками, а не через LinkAddress.toString().
            //
            // Ядро разбирает каждую строку как netip.MustParsePrefix — а этот
            // разбор ПАДАЕТ на всём, чего не понял, и зону вида %wlan0 он не
            // принимает. У любого телефона есть адрес IPv6 канального уровня
            // ровно с такой зоной, и из-за него весь список интерфейсов до
            // ядра не доезжал. Дальше по цепочке: selectInterfaces не находит
            // ни одного интерфейса, каждый UDP-запрос отвечает «no available
            // network interface», DNS не решает ни одного имени — и любая
            // страница грузится вечно, хотя туннель поднят.
            item.addresses = StringArray(
                link.linkAddresses.mapNotNull {
                    Interfaces.prefix(it.address?.hostAddress, it.prefixLength)
                }
            )

            item.flags = try {
                Interfaces.flags(
                    loopback = jvmInterface?.isLoopback ?: false,
                    pointToPoint = jvmInterface?.isPointToPoint ?: false,
                    multicast = jvmInterface?.supportsMulticast() ?: true
                )
            } catch (e: Exception) {
                // на Android 11+ часть свойств закрыта: оставляем «поднят»
                Interfaces.flags(loopback = false, pointToPoint = false, multicast = true)
            }

            item.dnsServer = StringArray(
                link.dnsServers.mapNotNull { Interfaces.dnsServer(it.hostAddress) }
            )
            out.add(item)
        }
        return InterfaceArray(out)
    }

    /**
     * Слежение за сетью под туннелем.
     *
     * Здесь была ошибка, из-за которой не работало вообще ничего.
     *
     * Мы брали registerDefaultNetworkCallback и activeNetwork — а они после
     * поднятия туннеля возвращают сам туннель. Ядру сообщалось «сеть по
     * умолчанию — tun0», оно с auto_detect_interface привязывало к ней свои
     * сокеты, и соединение до сервера уходило внутрь собственного туннеля.
     * Туннель при этом поднят, значок VPN горит, а любой запрос истекает по
     * времени — и в журнале ни одной ошибки, потому что ошибки и нет.
     *
     * Поэтому подписываемся запросом, а не «сетью по умолчанию»:
     * NetworkRequest.Builder по умолчанию требует NET_CAPABILITY_NOT_VPN,
     * то есть VPN-сети в такую подписку не попадают никогда. И берём
     * registerNetworkCallback, а не requestNetwork: второму нужно
     * разрешение CHANGE_NETWORK_STATE, а отбор у них одинаковый.
     */
    override fun startDefaultInterfaceMonitor(listener: InterfaceUpdateListener) {
        stopNetworkMonitor()
        interfaceListener = listener

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                synchronized(underlying) {
                    underlying.remove(network)
                    underlying.add(network)
                }
                notifyUnderlying()
            }

            override fun onLost(network: Network) {
                synchronized(underlying) {
                    underlying.remove(network)
                }
                notifyUnderlying()
            }

            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                notifyUnderlying()
            }

            override fun onLinkPropertiesChanged(network: Network, link: LinkProperties) {
                // onAvailable can arrive before the interface name/addresses.
                notifyUnderlying()
            }
        }
        networkCallback = callback

        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .build()
        try {
            connectivity.registerNetworkCallback(request, callback)
        } catch (e: Exception) {
            Log.w(TAG, "слежение за сетью не включилось", e)
        }

        synchronized(underlying) { underlying.addAll(connectivity.allNetworks) }
        notifyUnderlying()
    }

    /**
     * Сеть под туннелем — та, через которую ядро должно дозваниваться до
     * сервера. Берём из подписки; activeNetwork здесь использовать нельзя:
     * у приложения, которое само держит VPN, он возвращает этот самый VPN.
     */
    private fun underlyingNow(): Network? {
        val candidates = synchronized(underlying) { underlying.toList() }
            .mapNotNull { network ->
                val caps = connectivity.getNetworkCapabilities(network) ?: return@mapNotNull null
                if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ||
                    !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ||
                    connectivity.getLinkProperties(network)?.interfaceName == null) return@mapNotNull null
                network to caps
            }
        // Prefer the actual physical default when Android exposes it.
        connectivity.activeNetwork?.let { active ->
            if (candidates.any { it.first == active }) return active
        }
        return candidates.maxByOrNull { (_, caps) ->
            (if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) 100 else 0) +
                (if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) 10 else 0) +
                (if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) 2 else 0)
        }?.first
    }

    private fun notifyUnderlying() {
        val network = underlyingNow()
        setUnderlyingNetworks(network?.let { arrayOf(it) } ?: emptyArray())
        if (network != null) notifyDefault(network)
        else interfaceListener?.updateDefaultInterface("", -1, false, false)
    }

    private fun notifyDefault(network: Network) {
        val listener = interfaceListener ?: return
        val link = connectivity.getLinkProperties(network)
        val caps = connectivity.getNetworkCapabilities(network)
        val name = link?.interfaceName ?: return
        val index = try {
            java.net.NetworkInterface.getByName(name)?.index ?: -1
        } catch (e: Exception) {
            -1
        }
        val expensive = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == false
        val constrained = false
        listener.updateDefaultInterface(name, index, expensive, constrained)
    }

    override fun closeDefaultInterfaceMonitor(listener: InterfaceUpdateListener) {
        stopNetworkMonitor()
    }

    private fun stopNetworkMonitor() {
        networkCallback?.let {
            try {
                connectivity.unregisterNetworkCallback(it)
            } catch (e: Exception) {
                // уже снят
            }
        }
        networkCallback = null
        interfaceListener = null
        synchronized(underlying) { underlying.clear() }
        setUnderlyingNetworks(null)
    }

    override fun includeAllNetworks(): Boolean = false

    override fun underNetworkExtension(): Boolean = false

    override fun clearDNSCache() {
        // системного кэша имён, который можно сбросить, на Android нет
    }

    override fun readWIFIState(): WIFIState? = null

    /** Имена решает само ядро: свой преобразователь не подставляем. */
    override fun localDNSTransport(): LocalDNSTransport? = null

    override fun systemCertificates(): StringIterator = StringArray(emptyList())

    override fun sendNotification(notification: BoxNotification) {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val n = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(notification.title)
            .setContentText(notification.body)
            .setAutoCancel(true)
            .build()
        manager.notify(notification.identifier.hashCode(), n)
    }

    /* ------------------------------------------------------------------ */
    /* CommandServerHandler: что ядро сообщает нам                         */
    /* ------------------------------------------------------------------ */

    override fun serviceStop() {
        wantsTunnel = false
        if (!worker.isShutdown) worker.execute { stopTunnel() }
    }

    override fun serviceReload() {
        if (!worker.isShutdown) worker.execute {
            if (!wantsTunnel || destroyed) return@execute
            try {
                val store = Store(this)
                val profile = store.activeProfile() ?: error(getString(R.string.error_no_key))
                val config = ConfigBuilder.buildJson(profile, store.configOptions(File(filesDir, LOG_NAME).absolutePath))
                val server = commandServer ?: return@execute
                server.startOrReloadService(config, buildOverrides(store))
                runningProfile = profile
                sessionId++
                setStatus(Status.Started)
                startForegroundSafely(getString(R.string.status_connected, profile.name))
            } catch (e: Exception) {
                wantsTunnel = false
                stopTunnel(Messages.of(this, e))
            }
        }
    }

    override fun getSystemProxyStatus(): SystemProxyStatus =
        SystemProxyStatus().apply {
            available = false
            enabled = false
        }

    override fun setSystemProxyEnabled(enabled: Boolean) {
        // на Android системный прокси приложению не подчиняется
    }

    override fun writeDebugMessage(message: String) {
        Log.d(TAG, message)
    }

    /* ------------------------------------------------------------------ */
    /* Уведомление                                                         */
    /* ------------------------------------------------------------------ */

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.app_name), NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false)
            }
        )
    }

    private fun startForegroundSafely(text: String) {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val stop = PendingIntent.getService(
            this, 1,
            Intent(this, EvaVpnService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification: AndroidNotification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setContentIntent(open)
            .addAction(0, getString(R.string.action_disconnect), stop)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

        startForeground(NOTIFICATION_ID, notification)
    }

    private fun stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
    }
}

/** Список строк в виде, понятном ядру. */
class StringArray(private val items: List<String>) : StringIterator {
    private var index = 0
    override fun hasNext(): Boolean = index < items.size
    override fun next(): String = items[index++]
    override fun len(): Int = items.size
}

/** Список сетевых интерфейсов в виде, понятном ядру. */
class InterfaceArray(private val items: List<BoxNetworkInterface>) : NetworkInterfaceIterator {
    private var index = 0
    override fun hasNext(): Boolean = index < items.size
    override fun next(): BoxNetworkInterface = items[index++]
}
