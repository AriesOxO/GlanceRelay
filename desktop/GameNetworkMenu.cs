namespace PulseDesk;

internal sealed partial class GameNetwork
{
    internal static ToolStripMenuItem CreateMenu()
    {
        var menu = new ToolStripMenuItem("网络测量");
        var input = new ToolStripTextBox { AccessibleName = "测量目标 IP 地址", AutoSize = false, Width = 235, MaxLength = 64 };
        menu.DropDownItems.Add(new ToolStripLabel("目标 IP 地址 · 每秒一次 Ping"));
        menu.DropDownItems.Add(input);
        var start = menu.DropDownItems.Add("开始测量", null, (_, _) => {
            if (!Start(input.Text, restart: true))
            {
                MessageBox.Show("请输入单个有效的 IPv4 或 IPv6 地址。", "屏脉 · 网络测量");
                return;
            }
            menu.Checked = true;
        });
        var end = menu.DropDownItems.Add("停止测量", null, (_, _) => {
            Stop();
            menu.Checked = false;
        });
        input.KeyDown += (_, key) => {
            if (key.KeyCode != Keys.Enter) return;
            key.SuppressKeyPress = true;
            start.PerformClick();
        };
        menu.DropDownOpening += (_, _) => {
            end.Enabled = current != null;
            start.Text = current == null ? "开始测量" : "重新测量";
        };
        return menu;
    }
}
