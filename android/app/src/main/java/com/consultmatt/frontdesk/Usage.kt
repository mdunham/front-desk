package com.consultmatt.frontdesk

import org.json.JSONObject

/** One meter, in the server's words. [share] is how much is used, 0 to 1, or nothing when there's no limit to measure against. */
data class Meter(val name: String, val figure: String, val share: Float?, val note: String)

fun metersOf(body: JSONObject): List<Meter> {
    val list = body.optJSONArray("meters") ?: return emptyList()
    return (0 until list.length()).map { list.getJSONObject(it) }.map {
        Meter(it.getString("name"), it.getString("figure"), if (it.isNull("share")) null else it.getDouble("share").toFloat(), it.optString("note"))
    }
}

/** Why there are no meters. A server from before they existed says "Not found". */
fun usageError(reply: Reply) = if (reply.status == 404) "The server is older than the app, so it can't show this yet." else reply.error
