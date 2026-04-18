import fs from 'fs';
import DouyinLiveAssistant from './game.js';

/**
 * 主程序入口
 */
async function main() {
  try {
    // 读取配置文件
    console.log("正在加载配置文件...");
    const configContent = fs.readFileSync('./index.json', 'utf-8');
    const config = JSON.parse(configContent);

    // 验证必要配置
    if (!config.roomId || config.roomId === "请填写抖音直播间ID") {
      console.error("❌ 错误: 请在 index.json 中配置正确的直播间ID (roomId)");
      console.log("\n提示: roomId 不是直播间URL中的数字，需要通过开发者工具获取真实的房间ID");
      process.exit(1);
    }

    // 显示配置信息
    console.log("\n========== 抖音直播辅助工具 ==========");
    console.log("配置信息:");
    console.log(`  直播间ID: ${config.roomId}`);
    console.log(`  停留时间阈值: ${config.stayTimeThreshold / 1000}秒`);
    console.log(`  触发按键: '${config.triggerKey}'`);
    console.log(`  提醒消息模板: ${config.alertMessageTemplate}`);
    console.log(`  启用按键触发: ${config.enableKeyPress ? '是' : '否'}`);
    console.log(`  启用弹窗提醒: ${config.enableAlert ? '是' : '否'}`);
    console.log("======================================\n");

    // 创建并启动助手
    const assistant = new DouyinLiveAssistant(config);
    await assistant.init();

    // 定期显示统计信息（可选）
    setInterval(() => {
      const stats = assistant.getStats();
      console.log(`\n📊 统计: 在线观众 ${stats.totalViewers} | 已提醒 ${stats.alertedViewers} | 待触发 ${stats.pendingViewers}`);
    }, 30000); // 每30秒显示一次

    // 优雅退出处理
    process.on('SIGINT', async () => {
      console.log("\n\n收到退出信号...");
      await assistant.stop();
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      await assistant.stop();
      process.exit(0);
    });

  } catch (error) {
    console.error("程序运行错误:", error);
    process.exit(1);
  }
}

// 启动程序
main().catch(console.error);