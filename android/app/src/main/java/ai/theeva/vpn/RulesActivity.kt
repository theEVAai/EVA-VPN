package ai.theeva.vpn

import ai.theeva.vpn.core.Patterns
import ai.theeva.vpn.core.RuleAction
import ai.theeva.vpn.core.RuleModules
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.core.UserRule
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.Messages
import ai.theeva.vpn.ui.Ui
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Правила: готовые наборы и свои.
 *
 * Это замена списку программ с компьютера. Там человек выносит из туннеля
 * .exe; здесь — адреса. Чтобы не заставлять разбираться в видах правил,
 * как в Clash, приложение само определяет, что введено, и пишет об этом
 * обычными словами прямо под полем — до того, как правило будет добавлено.
 */
class RulesActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.rules_title)


    private lateinit var store: Store
    private lateinit var modulesCard: LinearLayout
    private lateinit var rulesCard: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)

        val column = content

        /* ---------------- готовые наборы ---------------- */
        column.addView(Ui.label(this, getString(R.string.rules_modules)))
        modulesCard = Ui.card(this)
        column.addView(modulesCard)
        renderModules()

        /* ---------------- свои правила ---------------- */
        column.addView(Ui.label(this, getString(R.string.rules_own)))
        column.addView(Ui.hint(this, getString(R.string.rules_explain)))

        val input = Ui.input(this, getString(R.string.rules_add_hint))
        column.addView(input)

        // объяснение обновляется на каждый символ: человек видит, как его
        // ввод понят, ещё до нажатия кнопки
        val understood = Ui.hint(this, "")
        column.addView(understood)

        input.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable?) {
                val text = s?.toString().orEmpty()
                understood.text = if (text.isBlank()) "" else Messages.meaning(this@RulesActivity, Patterns.understand(text))
            }

            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })

        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (action in listOf(RuleAction.PROXY, RuleAction.DIRECT, RuleAction.REJECT)) {
            val button = Ui.ghost(this, Messages.action(this, action))
            button.textSize = 10.5f
            button.setOnClickListener {
                val text = input.text.toString().trim()
                if (text.isEmpty()) {
                    toast(getString(R.string.rules_add_hint))
                    return@setOnClickListener
                }
                val list = store.userRules().toMutableList()
                list.removeAll { it.pattern.equals(text, ignoreCase = true) }
                list.add(UserRule(text, action))
                store.saveUserRules(list)
                input.setText("")
                understood.text = ""
                renderRules()
            }
            actions.addView(
                button,
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            )
        }
        column.addView(actions)
        column.addView(Ui.spacer(this, 10))

        rulesCard = Ui.card(this)
        column.addView(rulesCard)
        renderRules()
    }

    private fun renderModules() {
        modulesCard.removeAllViews()
        val enabled = store.enabledModules()

        RuleModules.ALL.forEachIndexed { index, module ->
            if (index > 0) modulesCard.addView(Ui.divider(this))

            val (name, hint) = Messages.module(this, module.key)
            val title = buildString {
                append(name)
                append("  ·  ")
                append(Messages.action(this@RulesActivity, module.action))
                if (module.required) append("  ·  ").append(getString(R.string.module_required))
            }
            modulesCard.addView(
                Ui.toggleRow(this, title, hint, enabled.contains(module.key)) { checked ->
                    store.setModuleEnabled(module.key, checked)
                }
            )
        }
    }

    private fun renderRules() {
        rulesCard.removeAllViews()
        val rules = store.userRules()

        if (rules.isEmpty()) {
            rulesCard.addView(Ui.row(this, getString(R.string.rules_empty), null, null))
            return
        }

        rules.forEachIndexed { index, rule ->
            if (index > 0) rulesCard.addView(Ui.divider(this))

            val remove = Ui.ghost(this, "×")
            remove.setOnClickListener {
                store.saveUserRules(store.userRules().filterNot { it.pattern == rule.pattern })
                renderRules()
            }

            val understood = Patterns.understand(rule.pattern)
            val title = Messages.action(this, rule.action) + ": " + rule.pattern
            rulesCard.addView(Ui.row(this, title, Messages.meaning(this, understood), remove))
        }
    }
}
