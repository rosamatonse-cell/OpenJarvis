package com.liedson.jarvis

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.view.View
import kotlin.math.min

class JarvisFloatingOrb(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    @Volatile var speaking = false
    private var phase = 0f

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val side = min(width, height).toFloat()
        val cx = width / 2f
        val cy = height / 2f
        val radius = side * 0.43f
        phase += 0.12f
        paint.shader = RadialGradient(cx - radius * .28f, cy - radius * .35f, radius * 1.7f,
            intArrayOf(Color.rgb(225, 252, 255), Color.rgb(32, 172, 238), Color.rgb(3, 36, 75)),
            floatArrayOf(0f, .36f, 1f), Shader.TileMode.CLAMP)
        canvas.drawCircle(cx, cy, radius, paint)
        paint.shader = null
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = side * .012f
        paint.color = 0x99DDFBFF.toInt()
        canvas.drawCircle(cx, cy, radius * .91f, paint)
        paint.style = Paint.Style.FILL
        val eyeY = cy - radius * .12f
        val eyeGap = radius * .42f
        val eyeW = radius * .18f
        val blink = if (phase % 48f < 1.4f) .12f else 1f
        paint.color = Color.WHITE
        canvas.drawOval(cx - eyeGap - eyeW, eyeY - eyeW * blink, cx - eyeGap + eyeW, eyeY + eyeW * blink, paint)
        canvas.drawOval(cx + eyeGap - eyeW, eyeY - eyeW * blink, cx + eyeGap + eyeW, eyeY + eyeW * blink, paint)
        paint.color = 0xFF06345A.toInt()
        canvas.drawCircle(cx - eyeGap, eyeY, eyeW * .42f, paint)
        canvas.drawCircle(cx + eyeGap, eyeY, eyeW * .42f, paint)
        paint.color = 0xFFEFFFFF.toInt()
        if (speaking) {
            val open = .11f + (kotlin.math.abs(kotlin.math.sin(phase)) * .14f)
            canvas.drawOval(cx - radius * .16f, cy + radius * .26f - radius * open,
                cx + radius * .16f, cy + radius * .26f + radius * open, paint)
        } else {
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = side * .018f
            canvas.drawArc(cx - radius * .19f, cy + radius * .08f, cx + radius * .19f, cy + radius * .48f,
                15f, 150f, false, paint)
            paint.style = Paint.Style.FILL
        }
        postInvalidateDelayed(55)
    }
}