import axios from 'axios';
import { exec } from 'child_process';

/**
 * 抖音直播辅助工具 - 核心逻辑类
 */
class DouyinLiveAssistant {
  constructor(config) {
    this.config = config;
    // 存储观众信息: { userId: { username, enterTime, alerted } }
    this.viewers = new Map();
    // 定时器
    this.checkInterval = null;
    this.pollingInterval = null;
    // 存储上一次获取的观众列表，用于比较进出
    this.previousViewers = new Set();
    // 轮询失败次数统计
    this.pollingFailures = 0;
    this.maxPollingFailures = 5;
  }

  /**
   * 初始化直播间监听
   */
  async init() {
    try {
      console.log(`正在连接直播间: ${this.config.roomId}`);
      console.log("✓ 开始轮询直播间数据");
      console.log(`停留时间阈值: ${this.config.stayTimeThreshold / 1000}秒`);
      
      // 显示重要提示
      console.log("\n💡 重要提示:");
      console.log("  1. 抖音API需要真实的直播间ID（不是URL中的数字）");
      console.log("  2. 可能需要提供有效的Cookie信息才能获取观众数据");
      console.log("  3. 如果持续无法获取数据，请检查index.json中的配置");
      
      // 启动轮询获取观众数据
      this.startPolling();
      
      // 启动停留时间检查
      this.startChecking();

    } catch (error) {
      console.error("初始化失败:", error);
      throw error;
    }
  }

  /**
   * 启动轮询获取观众数据
   */
  startPolling() {
    // 每5秒获取一次观众数据
    this.pollingInterval = setInterval(async () => {
      try {
        await this.fetchViewerData();
        // 重置失败计数
        this.pollingFailures = 0;
      } catch (error) {
        this.pollingFailures++;
        console.error(`获取观众数据失败 (${this.pollingFailures}/${this.maxPollingFailures}):`, error.message);
        
        // 如果连续失败次数超过最大值，给出警告
        if (this.pollingFailures >= this.maxPollingFailures) {
          console.warn("\n⚠️  警告: 连续多次无法获取观众数据");
          console.warn("  可能的原因:");
          console.warn("  1. 直播间ID不正确（需要真实的房间ID，不是URL中的数字）");
          console.warn("  2. 需要提供有效的Cookie信息");
          console.warn("  3. 抖音API地址已变更");
          console.warn("  4. 网络连接问题");
          console.warn("\n  建议检查index.json配置");
        }
      }
    }, 5000);
    
    console.log("✓ 已启动观众数据轮询");
  }

  /**
   * 获取观众数据（需要根据实际情况调整API地址和参数）
   */
  async fetchViewerData() {
    try {
      // 构建请求头
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
        'Referer': `https://live.douyin.com/`,
      };
      
      // 如果配置了Cookie且不为空，则添加到请求头
      if (this.config.douyinCookie && this.config.douyinCookie.trim() !== "" && !this.config.douyinCookie.includes("请在此处")) {
        headers['Cookie'] = this.config.douyinCookie;
      }
      
      // 尝试使用不同的API端点
      console.log("正在获取直播间数据...");
      
      // 尝试使用直播间详情API
      try {
        const liveRoomResponse = await axios.get(`https://live.douyin.com/${this.config.roomId}`, {
          headers: headers,
          timeout: 10000 // 10秒超时
        });
        
        console.log(`直播间页面状态码: ${liveRoomResponse.status}`);
        
        // 检查是否是验证码页面
        if (liveRoomResponse.data.includes('验证码') || liveRoomResponse.data.includes('captcha')) {
          console.warn("⚠️  需要进行人机验证，请提供有效的Cookie信息");
          return;
        }
        
        // 解析HTML页面提取观众信息
        this.processLiveRoomPage(liveRoomResponse.data);
        return;
      } catch (pageError) {
        console.log("直播间页面获取失败，尝试API接口...");
      }
      
      // 尝试使用API接口
      const apiResponse = await axios.get(`https://webcast.amemv.com/webcast/room/reflow/info/?room_id=${this.config.roomId}&live_id=1`, {
        headers: headers,
        timeout: 10000 // 10秒超时
      });

      // 输出响应状态码帮助调试
      console.log(`API状态码: ${apiResponse.status}`);
      
      // 解析响应数据
      if (apiResponse.data && apiResponse.data.data) {
        this.processRoomData(apiResponse.data.data);
      } else {
        // 如果没有返回期望的数据结构，尝试其他可能的结构
        console.log("收到响应但数据结构不符合预期，正在尝试解析...");
        this.processAlternativeData(apiResponse.data);
      }
    } catch (error) {
      // 如果是403或类似的认证错误，给出提示
      if (error.response) {
        console.log(`HTTP错误响应 - 状态码: ${error.response.status}`);
        if (error.response.data) {
          console.log(`响应数据: ${JSON.stringify(error.response.data).substring(0, 200)}...`);
        }
        
        if (error.response.status === 403) {
          console.warn("警告: 可能需要登录或提供有效的认证信息才能获取观众数据");
        } else if (error.response.status === 404) {
          console.warn("警告: 直播间ID可能不正确或直播间不存在");
        }
      } else if (error.request) {
        console.error("网络错误: 无法连接到服务器");
      }
      // 重新抛出错误供上层处理
      throw error;
    }
  }

  /**
   * 处理直播间页面
   */
  processLiveRoomPage(html) {
    // 解析HTML页面提取观众信息
    console.log("正在解析直播间页面...");
    
    // 尝试提取在线观众信息
    try {
      // 查找包含观众信息的JSON数据 - 尝试多种模式
      const patterns = [
        /"roomInfo":\s*({[^}]+})/,
        /"room":\s*({[^}]+})/,
        /"data":\s*({[^}]+})/
      ];
      
      let roomInfo = null;
      for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match) {
          try {
            roomInfo = JSON.parse(match[1]);
            break;
          } catch (e) {
            // 继续尝试下一个模式
          }
        }
      }
      
      if (roomInfo) {
        console.log(`直播间标题: ${roomInfo.title || '未知'}`);
        console.log(`在线人数: ${roomInfo.onlineUserCount || roomInfo.user_count || '未知'}`);
      }
      
      // 查找在线观众列表 - 尝试多种模式
      const userListPatterns = [
        /"onlineUserList":\s*(\[[^\]]*\])/,
        /"userList":\s*(\[[^\]]*\])/,
        /"users":\s*(\[[^\]]*\])/
      ];
      
      let userList = null;
      for (const pattern of userListPatterns) {
        const match = html.match(pattern);
        if (match) {
          try {
            userList = JSON.parse(match[1]);
            break;
          } catch (e) {
            // 继续尝试下一个模式
          }
        }
      }
      
      if (userList) {
        console.log(`检测到 ${userList.length} 个观众`);
        this.processViewerList(userList);
      } else {
        console.log("未找到在线观众列表");
        // 输出部分HTML内容帮助调试
        console.log("页面预览:", html.substring(0, 500) + "...");
      }
    } catch (error) {
      console.error("解析HTML页面时出错:", error.message);
    }
  }

  /**
   * 处理观众列表
   */
  processViewerList(userList) {
    const currentViewers = new Set();
    
    try {
      userList.forEach(user => {
        const userId = user.id || user.user_id || user.uid || user.userId;
        const username = user.nickname || user.name || user.display_name || user.userName || `用户${userId}`;
        
        if (userId) {
          currentViewers.add(userId);
          
          // 如果是新观众，触发进入事件
          if (!this.previousViewers.has(userId)) {
            this.handleMemberEnter({
              userId: userId,
              uniqueId: userId,
              nickname: username
            });
          }
        }
      });
      
      // 检查是否有观众离开
      this.previousViewers.forEach(userId => {
        if (!currentViewers.has(userId)) {
          const viewer = this.viewers.get(userId);
          if (viewer) {
            this.handleMemberLeave({
              userId: userId,
              uniqueId: userId,
              nickname: viewer.username
            });
          }
        }
      });
      
      // 更新previousViewers
      this.previousViewers = currentViewers;
    } catch (error) {
      console.error("处理观众列表时出错:", error.message);
    }
  }

  /**
   * 处理直播间数据
   */
  processRoomData(data) {
    try {
      // 提取直播间状态信息
      if (data.room) {
        const room = data.room;
        console.log(`直播间状态: ${room.status === 1 ? '直播中' : '未直播'}`);
        
        // 输出一些调试信息
        console.log(`直播间标题: ${room.title || '未知'}`);
        console.log(`在线人数: ${room.onlineUserCount || room.user_count || '未知'}`);
        
        // 如果直播间正在直播，尝试获取观众列表
        if (room.status === 1) {
          this.processViewerData(data);
        } else {
          console.log("直播间未直播，跳过观众数据获取");
        }
      } else {
        console.log("未找到直播间信息");
        this.processAlternativeData(data);
      }
    } catch (error) {
      console.error("处理直播间数据时出错:", error.message);
    }
  }

  /**
   * 处理替代数据结构
   */
  processAlternativeData(data) {
    // 这里可以添加对不同数据结构的处理逻辑
    // 暂时输出数据结构帮助用户调试
    console.log("当前数据结构:", JSON.stringify(data, null, 2).substring(0, 500) + "...");
  }

  /**
   * 处理观众数据
   */
  processViewerData(data) {
    // 这里需要根据实际返回的数据结构调整
    // 以下是一个假设的数据结构示例
    const currentViewers = new Set();
    
    try {
      // 尝试多种可能的数据结构路径
      let userList = null;
      
      // 路径1: data.room.onlineUserList
      if (data.room && data.room.onlineUserList) {
        userList = data.room.onlineUserList;
      }
      // 路径2: data.data.room.onlineUserList
      else if (data.data && data.data.room && data.data.room.onlineUserList) {
        userList = data.data.room.onlineUserList;
      }
      // 路径3: data.user_list
      else if (data.user_list) {
        userList = data.user_list;
      }
      // 路径4: data.data.userList
      else if (data.data && data.data.userList) {
        userList = data.data.userList;
      }
      // 路径5: data.users
      else if (data.users) {
        userList = data.users;
      }
      
      if (userList) {
        console.log(`检测到 ${userList.length} 个观众`);
        userList.forEach(user => {
          const userId = user.id || user.user_id || user.uid || user.userId;
          const username = user.nickname || user.name || user.display_name || user.userName || `用户${userId}`;
          
          if (userId) {
            currentViewers.add(userId);
            
            // 如果是新观众，触发进入事件
            if (!this.previousViewers.has(userId)) {
              this.handleMemberEnter({
                userId: userId,
                uniqueId: userId,
                nickname: username
              });
            }
          }
        });
        
        // 检查是否有观众离开
        this.previousViewers.forEach(userId => {
          if (!currentViewers.has(userId)) {
            const viewer = this.viewers.get(userId);
            if (viewer) {
              this.handleMemberLeave({
                userId: userId,
                uniqueId: userId,
                nickname: viewer.username
              });
            }
          }
        });
        
        // 更新previousViewers
        this.previousViewers = currentViewers;
      } else {
        // 如果没有找到用户列表，输出调试信息
        console.log("未找到用户列表，当前数据结构:", JSON.stringify(data, null, 2).substring(0, 500) + "...");
      }
    } catch (error) {
      console.error("处理观众数据时出错:", error.message);
    }
  }

  /**
   * 处理观众进入事件
   */
  handleMemberEnter(data) {
    const userId = data.uniqueId || data.userId || data.id;
    const username = data.nickname || data.uniqueId || data.name || `用户${userId}`;
    
    // 避免重复添加
    if (this.viewers.has(userId)) {
      return;
    }
    
    console.log(`👤 观众进入: ${username} (ID: ${userId})`);

    // 记录观众进入时间
    this.viewers.set(userId, {
      userId,
      username,
      enterTime: Date.now(),
      alerted: false
    });
  }

  /**
   * 处理观众离开事件
   */
  handleMemberLeave(data) {
    const userId = data.uniqueId || data.userId || data.id;
    const viewer = this.viewers.get(userId);
    
    if (viewer) {
      console.log(`👋 观众离开: ${viewer.username}`);
      this.viewers.delete(userId);
    }
  }

  /**
   * 启动定期检查观众停留时间
   */
  startChecking() {
    // 每秒检查一次
    this.checkInterval = setInterval(() => {
      this.checkViewersStayTime();
    }, 1000);
    
    console.log("✓ 已启动停留时间监控");
  }

  /**
   * 停止检查
   */
  stopChecking() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
    
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
    }
    
    console.log("✓ 已停止所有监控");
  }

  /**
   * 检查所有观众的停留时间
   */
  checkViewersStayTime() {
    const now = Date.now();
    
    this.viewers.forEach((viewer) => {
      const stayTime = now - viewer.enterTime;
      
      // 如果停留时间达到阈值且未触发过提醒
      if (stayTime >= this.config.stayTimeThreshold && !viewer.alerted) {
        this.triggerAlert(viewer);
        viewer.alerted = true; // 标记为已提醒，避免重复触发
      }
    });
  }

  /**
   * 触发提醒操作
   */
  triggerAlert(viewer) {
    console.log(`\n🔔 触发提醒: ${viewer.username} 停留时间已达 ${this.config.stayTimeThreshold / 1000}秒`);

    // 1. 触发键盘按键（使用 PowerShell）
    if (this.config.enableKeyPress) {
      this.pressKey(this.config.triggerKey, this.config.keyModifiers || []);
    }

    // 2. 弹出提醒窗口
    if (this.config.enableAlert) {
      this.showAlert(viewer);
    }
  }

  /**
   * 模拟键盘按键（使用 PowerShell）
   */
  pressKey(key, modifiers = []) {
    try {
      console.log(`⌨️  按下按键: ${modifiers.length > 0 ? modifiers.join('+') + '+' : ''}${key}`);
      
      // 构建 PowerShell 命令
      let keys = [...modifiers, key];
      let psScript = '';
      
      // 按下所有键
      for (let i = 0; i < keys.length; i++) {
        psScript += `[System.Windows.Forms.SendKeys]::SendWait('{${keys[i]}}'); `;
      }
      
      // 添加延迟确保按键被处理
      psScript += "Start-Sleep -Milliseconds 100";
      
      // 执行 PowerShell 命令
      const command = `powershell -Command "Add-Type -AssemblyName System.Windows.Forms; ${psScript}"`;
      
      exec(command, (error) => {
        if (error) {
          console.error("按键模拟失败:", error.message);
        }
      });

    } catch (error) {
      console.error("按键模拟失败:", error.message);
    }
  }

  /**
   * 显示提醒弹窗
   */
  showAlert(viewer) {
    try {
      // 替换模板中的用户名占位符
      const message = this.config.alertMessageTemplate.replace('{username}', viewer.username);
      
      console.log(`💬 弹窗消息: ${message}`);

      // Windows 平台使用 PowerShell 显示弹窗
      if (process.platform === 'win32') {
        const title = this.config.alertTitle || '直播提醒';
        
        // 使用 PowerShell 显示消息框
        const psCommand = `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${message}', '${title}', 'OK', 'Information')`;
        
        exec(`powershell -Command "${psCommand}"`, (error) => {
          if (error) {
            console.error("弹窗显示失败:", error.message);
          }
        });
      } else {
        // 其他平台可以使用 node-notifier 等库
        console.log(`⚠️  当前平台 ${process.platform} 暂不支持原生弹窗，请在配置中禁用或使用其他通知方式`);
      }

    } catch (error) {
      console.error("弹窗显示失败:", error);
    }
  }

  /**
   * 停止监听并清理资源
   */
  async stop() {
    console.log("\n正在停止监听...");
    
    this.stopChecking();
    
    this.viewers.clear();
    this.previousViewers.clear();
    console.log("✓ 已停止");
  }

  /**
   * 获取当前在线观众列表
   */
  getOnlineViewers() {
    return Array.from(this.viewers.values());
  }

  /**
   * 获取统计信息
   */
  getStats() {
    const viewers = this.getOnlineViewers();
    return {
      totalViewers: viewers.length,
      alertedViewers: viewers.filter(v => v.alerted).length,
      pendingViewers: viewers.filter(v => !v.alerted).length
    };
  }
}

export default DouyinLiveAssistant;