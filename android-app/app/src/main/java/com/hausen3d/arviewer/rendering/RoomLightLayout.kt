package com.hausen3d.arviewer.rendering

import kotlin.math.sqrt

data class Vec3(val x: Float, val y: Float, val z: Float)

data class RoomBounds(val min: Vec3, val max: Vec3) {
    val center: Vec3
        get() = Vec3(
            (min.x + max.x) * 0.5f,
            (min.y + max.y) * 0.5f,
            (min.z + max.z) * 0.5f
        )

    fun union(other: RoomBounds) = RoomBounds(
        min = Vec3(
            minOf(min.x, other.min.x),
            minOf(min.y, other.min.y),
            minOf(min.z, other.min.z)
        ),
        max = Vec3(
            maxOf(max.x, other.max.x),
            maxOf(max.y, other.max.y),
            maxOf(max.z, other.max.z)
        )
    )

    val diagonal: Float
        get() {
            val x = max.x - min.x
            val y = max.y - min.y
            val z = max.z - min.z
            return sqrt(x * x + y * y + z * z)
        }
}

data class RoomLightAncestor(val entityId: Int, val name: String)

data class RoomLightGeometry(
    val localBounds: RoomBounds,
    val xAxis: Vec3,
    val yAxis: Vec3,
    val zAxis: Vec3,
    val translation: Vec3
)

data class NamedRoomBounds(
    val name: String,
    val bounds: RoomBounds,
    /** Outer-to-inner transform ancestors, excluding this renderable's own name. */
    val ancestors: List<RoomLightAncestor> = emptyList(),
    val entityId: Int? = null,
    val geometry: RoomLightGeometry? = null
)

enum class RoomLightKind { CEILING, CEILING_BOUNCE, WINDOW }

data class RoomLightSpec(
    val kind: RoomLightKind,
    val position: Vec3,
    val direction: Vec3?,
    val watts: Float,
    val temperatureKelvin: Float,
    val falloff: Float
)

/** 局部灯使用 glTF 的 Y-up 坐标，优先从实际灯具与窗框布光。 */
object RoomLightLayout {
    const val CEILING_WATTS = 65f
    const val CEILING_TEMPERATURE_K = 4700f
    const val CEILING_DROP_M = 0.30f
    const val CEILING_BOUNCE_WATTS = 28f
    const val CEILING_BOUNCE_EXTRA_DROP_M = 1.20f
    const val CEILING_BOUNCE_WINDOW_SHIFT = 0.20f
    const val CEILING_BOUNCE_TEMPERATURE_K = 6500f
    const val CEILING_CORNER_BOUNCE_WATTS = 18f
    const val CEILING_CORNER_BOUNCE_INSET_M = 0.45f
    const val CEILING_CORNER_BOUNCE_SPAN = 0.80f
    const val CEILING_CORNER_BOUNCE_MIN_HALF_WIDTH_M = 1.50f
    const val WINDOW_WATTS = 220f
    const val WINDOW_TEMPERATURE_K = 6500f
    const val WINDOW_INSET_M = 0.08f
    const val WINDOW_DOWN_TILT = 0.10f
    const val LIGHT_FALLOFF_MULTIPLIER = 2.0f

    private val windowGroup = Regex("^window(?:[_-]?\\d+)?", RegexOption.IGNORE_CASE)
    private val windowAncestor = Regex("^window(?:[_-]?\\d+)?(?:$|[_ .-])", RegexOption.IGNORE_CASE)
    private val windowCovering = Regex("drape|sheer|curtain|blind", RegexOption.IGNORE_CASE)
    private val windowHelper = Regex("bench|daylight|backdrop", RegexOption.IGNORE_CASE)
    private val ceilingPanel = Regex("^ceiling\\d+$", RegexOption.IGNORE_CASE)
    private val linearFixture = Regex("^linear light housing(?:\\.\\d+)?$", RegexOption.IGNORE_CASE)

    // This is the composite mesh used by the office sample, not any frame
    // whose name happens to contain a covering word later in the string.
    private val compositeWindow = Regex(
        "^window(?:[_-]?\\d+)?_frame_fixed_lights_sill_blind(?:\\.\\d+)?$",
        RegexOption.IGNORE_CASE
    )

    private fun excludedWindowPart(name: String): Boolean =
        windowHelper.containsMatchIn(name) ||
            (windowCovering.containsMatchIn(name) && !compositeWindow.matches(name))

    private data class WindowKey(val entityId: Int?, val name: String)

    private fun windowKey(part: NamedRoomBounds, ancestorEntities: Set<Int>): WindowKey? {
        val path = part.ancestors.map { it.name } + part.name
        val root = part.ancestors.indexOfFirst { windowAncestor.containsMatchIn(it.name) }
            .takeIf { it >= 0 } ?: part.ancestors.size
        // Outer containers such as CurtainWall do not describe a window covering.
        if (path.drop(root).any(::excludedWindowPart)) return null
        val group = windowGroup.find(path[root])?.value ?: return null
        val rootEntity = part.ancestors.getOrNull(root)?.entityId
            // A renderable window root and its descendants must share one group.
            ?: part.entityId?.takeIf { it in ancestorEntities }
        val rootName = if (rootEntity != null) path[root] else group
        val name = (path.take(root) + rootName).joinToString("\u0000") { it.lowercase() }
        return WindowKey(rootEntity, name)
    }

    fun shellBounds(parts: List<NamedRoomBounds>, fallback: RoomBounds): RoomBounds {
        return parts.filter {
            it.name.startsWith("wall", ignoreCase = true) ||
                it.name.startsWith("floor", ignoreCase = true) ||
                ceilingPanel.matches(it.name)
        }.map { it.bounds }.reduceOrNull(RoomBounds::union) ?: fallback
    }

    /** [maxLocalLights] 限制直射主灯；近窗可额外有中央补光，宽窗两端再各有一盏角落补光。 */
    fun plan(room: RoomBounds, parts: List<NamedRoomBounds>, maxLocalLights: Int = 4): List<RoomLightSpec> {
        if (maxLocalLights <= 0) return emptyList()
        val falloff = (room.diagonal * LIGHT_FALLOFF_MULTIPLIER).coerceAtLeast(1f)

        val ceilingParts = parts.filter { linearFixture.matches(it.name) }.ifEmpty {
            parts.filter { ceilingPanel.matches(it.name) }
        }
        val ceilingLights = ceilingParts.sortedBy { it.name }.map { part ->
            val center = part.bounds.center
            RoomLightSpec(
                kind = RoomLightKind.CEILING,
                position = Vec3(center.x, part.bounds.min.y - CEILING_DROP_M, center.z),
                direction = Vec3(0f, -1f, 0f),
                watts = CEILING_WATTS,
                temperatureKelvin = CEILING_TEMPERATURE_K,
                falloff = falloff
            )
        }

        val ancestorEntities = parts.flatMap { it.ancestors }.map { it.entityId }.toSet()
        val windowGroups = parts.mapNotNull { part -> windowKey(part, ancestorEntities)?.let { it to part } }
            .groupBy({ it.first }, { it.second })
            .map { (key, group) ->
                val bounds = group.map { it.bounds }.reduce(RoomBounds::union)
                key to WindowGroup(bounds, windowPlane(group, bounds, room.center))
            }
            // Entity IDs identify groups but must not decide which lights survive
            // the budget: IDs may change when the same model is loaded again.
            .sortedWith(compareBy({ it.first.name },
                { it.second.bounds.min.x }, { it.second.bounds.min.y }, { it.second.bounds.min.z },
                { it.second.bounds.max.x }, { it.second.bounds.max.y }, { it.second.bounds.max.z }))
        val windowLights = windowGroups.map { (_, group) ->
            val bounds = group.bounds
            val center = bounds.center
            val roomCenter = room.center
            var inwardX = roomCenter.x - center.x
            var inwardZ = roomCenter.z - center.z
            val length = sqrt(inwardX * inwardX + inwardZ * inwardZ)
            if (length < 1e-6f) {
                inwardX = 0f
                inwardZ = 1f
            } else {
                inwardX /= length
                inwardZ /= length
            }
            val directionLength = sqrt(1f + WINDOW_DOWN_TILT * WINDOW_DOWN_TILT)
            RoomLightSpec(
                kind = RoomLightKind.WINDOW,
                position = Vec3(
                    center.x + inwardX * WINDOW_INSET_M,
                    center.y,
                    center.z + inwardZ * WINDOW_INSET_M
                ),
                direction = Vec3(
                    inwardX / directionLength,
                    -WINDOW_DOWN_TILT / directionLength,
                    inwardZ / directionLength
                ),
                watts = WINDOW_WATTS,
                temperatureKelvin = WINDOW_TEMPERATURE_K,
                falloff = falloff
            )
        }

        val ceilingBudget = if (windowLights.isEmpty()) maxLocalLights else maxLocalLights - 1
        val directLights = (ceilingLights.take(ceilingBudget) + windowLights).take(maxLocalLights)
        val window = directLights.firstOrNull { it.kind == RoomLightKind.WINDOW }
        val nearWindowLamp = if (window != null && parts.any { linearFixture.matches(it.name) }) {
            directLights.filter { it.kind == RoomLightKind.CEILING }.minByOrNull { lamp ->
                val dx = lamp.position.x - window.position.x
                val dz = lamp.position.z - window.position.z
                dx * dx + dz * dz
            }
        } else {
            null
        }
        val centralBounce = nearWindowLamp?.let { lamp ->
            lamp.copy(
                kind = RoomLightKind.CEILING_BOUNCE,
                position = Vec3(
                    lamp.position.x + (window!!.position.x - lamp.position.x) *
                        CEILING_BOUNCE_WINDOW_SHIFT,
                    lamp.position.y - CEILING_BOUNCE_EXTRA_DROP_M,
                    lamp.position.z + (window.position.z - lamp.position.z) *
                        CEILING_BOUNCE_WINDOW_SHIFT
                ),
                direction = Vec3(0f, 1f, 0f),
                watts = CEILING_BOUNCE_WATTS,
                temperatureKelvin = CEILING_BOUNCE_TEMPERATURE_K
            )
        }
        val selectedWindow = window?.let { selected ->
            windowGroups.getOrNull(windowLights.indexOf(selected))?.second
        }
        val cornerBounces = if (nearWindowLamp != null && selectedWindow?.plane != null) {
            windowCornerBounces(nearWindowLamp, selectedWindow.bounds, selectedWindow.plane)
        } else {
            emptyList()
        }
        return directLights + listOfNotNull(centralBounce) + cornerBounces
    }

    private data class WindowGroup(val bounds: RoomBounds, val plane: WindowPlane?)

    private data class WindowPlane(val inward: Vec3, val tangent: Vec3, val halfWidth: Float)

    private fun windowPlane(
        parts: List<NamedRoomBounds>,
        bounds: RoomBounds,
        roomCenter: Vec3
    ): WindowPlane? {
        if (parts.all { it.geometry == null }) return axisAlignedWindowPlane(bounds, roomCenter)
        val geometries = parts.map { it.geometry ?: return null }
        val axes = geometries.map { geometry ->
            val local = geometry.localBounds
            val sizeX = (local.max.x - local.min.x) * sqrt(dot(geometry.xAxis, geometry.xAxis))
            val sizeZ = (local.max.z - local.min.z) * sqrt(dot(geometry.zAxis, geometry.zAxis))
            if (sizeX <= 1e-6f || sizeZ <= 1e-6f || sizeX == sizeZ) return null
            val normal = horizontalDirection(if (sizeX < sizeZ) geometry.xAxis else geometry.zAxis)
                ?: return null
            val tangent = horizontalDirection(if (sizeX < sizeZ) geometry.zAxis else geometry.xAxis)
                ?: return null
            if (kotlin.math.abs(dot(normal, tangent)) > 1e-3f) return null
            normal to tangent
        }
        val reference = axes.first().first
        if (axes.any { kotlin.math.abs(dot(it.first, reference)) < 0.999f }) return null

        val toRoom = Vec3(
            roomCenter.x - bounds.center.x,
            0f,
            roomCenter.z - bounds.center.z
        )
        val normal = if (dot(reference, toRoom) >= 0f) {
            reference
        } else {
            Vec3(-reference.x, 0f, -reference.z)
        }
        if (kotlin.math.abs(dot(normal, toRoom)) < 1e-6f) return null
        val tangent = Vec3(-normal.z, 0f, normal.x)
        var minProjection = Float.POSITIVE_INFINITY
        var maxProjection = Float.NEGATIVE_INFINITY
        geometries.forEach { geometry ->
            val local = geometry.localBounds
            val center = local.center
            val worldCenter = Vec3(
                geometry.translation.x + geometry.xAxis.x * center.x +
                    geometry.yAxis.x * center.y + geometry.zAxis.x * center.z,
                geometry.translation.y + geometry.xAxis.y * center.x +
                    geometry.yAxis.y * center.y + geometry.zAxis.y * center.z,
                geometry.translation.z + geometry.xAxis.z * center.x +
                    geometry.yAxis.z * center.y + geometry.zAxis.z * center.z
            )
            val centerProjection = dot(worldCenter, tangent)
            val radius = kotlin.math.abs(dot(geometry.xAxis, tangent)) *
                (local.max.x - local.min.x) * 0.5f +
                kotlin.math.abs(dot(geometry.yAxis, tangent)) *
                (local.max.y - local.min.y) * 0.5f +
                kotlin.math.abs(dot(geometry.zAxis, tangent)) *
                (local.max.z - local.min.z) * 0.5f
            minProjection = minOf(minProjection, centerProjection - radius)
            maxProjection = maxOf(maxProjection, centerProjection + radius)
        }
        val halfWidth = (maxProjection - minProjection) * 0.5f
        if (!halfWidth.isFinite() || halfWidth <= 0f) return null
        return WindowPlane(normal, tangent, halfWidth)
    }

    private fun axisAlignedWindowPlane(bounds: RoomBounds, roomCenter: Vec3): WindowPlane? {
        val sizeX = bounds.max.x - bounds.min.x
        val sizeZ = bounds.max.z - bounds.min.z
        val normal = when {
            sizeX < sizeZ -> Vec3(1f, 0f, 0f)
            sizeZ < sizeX -> Vec3(0f, 0f, 1f)
            else -> return null
        }
        val toRoom = Vec3(roomCenter.x - bounds.center.x, 0f, roomCenter.z - bounds.center.z)
        if (kotlin.math.abs(dot(normal, toRoom)) < 1e-6f) return null
        val inward = if (dot(normal, toRoom) > 0f) {
            normal
        } else {
            Vec3(-normal.x, 0f, -normal.z)
        }
        return WindowPlane(inward, Vec3(-inward.z, 0f, inward.x), maxOf(sizeX, sizeZ) * 0.5f)
    }

    private fun horizontalDirection(vector: Vec3): Vec3? {
        val length = sqrt(vector.x * vector.x + vector.y * vector.y + vector.z * vector.z)
        val horizontalLength = sqrt(vector.x * vector.x + vector.z * vector.z)
        if (horizontalLength < 1e-6f || kotlin.math.abs(vector.y) > length * 1e-3f) return null
        return Vec3(vector.x / horizontalLength, 0f, vector.z / horizontalLength)
    }

    private fun dot(a: Vec3, b: Vec3) = a.x * b.x + a.y * b.y + a.z * b.z

    private fun windowCornerBounces(
        lamp: RoomLightSpec,
        bounds: RoomBounds,
        plane: WindowPlane
    ): List<RoomLightSpec> {
        if (plane.halfWidth < CEILING_CORNER_BOUNCE_MIN_HALF_WIDTH_M) return emptyList()

        val center = bounds.center
        return listOf(-1f, 1f).map { side ->
            val along = side * plane.halfWidth * CEILING_CORNER_BOUNCE_SPAN
            RoomLightSpec(
                kind = RoomLightKind.CEILING_BOUNCE,
                position = Vec3(
                    center.x + plane.inward.x * CEILING_CORNER_BOUNCE_INSET_M + plane.tangent.x * along,
                    lamp.position.y - CEILING_BOUNCE_EXTRA_DROP_M,
                    center.z + plane.inward.z * CEILING_CORNER_BOUNCE_INSET_M + plane.tangent.z * along
                ),
                direction = Vec3(0f, 1f, 0f),
                watts = CEILING_CORNER_BOUNCE_WATTS,
                temperatureKelvin = CEILING_BOUNCE_TEMPERATURE_K,
                falloff = lamp.falloff
            )
        }
    }
}
