import express, { Request, Response, Express } from 'express';
import axios, { AxiosInstance, AxiosError } from 'axios';
import { z } from 'zod';
import cors from 'cors';

// Bytebot API配置接口
export interface BytebotConfig {
  apiUrl?: string;
  apiKey: string;
}

// Bytebot API响应类型
interface BytebotMessageResponse {
  id: string;
  content: string;
  conversationId: string;
  timestamp: string;
}

interface BytebotConversation {
  id: string;
  title?: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    id: string;
    content: string;
    role: 'user' | 'assistant';
    timestamp: string;
  }>;
}

interface BytebotConversationResponse {
  conversation: BytebotConversation;
}

interface BytebotCreateConversationResponse {
  conversation: {
    id: string;
    title?: string;
    createdAt: string;
  };
}

// 定义工具类型
interface McpTool {
  name: string;
  description: string;
  parameters: z.ZodSchema<any>;
}

// 定义Bytebot客户端
export class BytebotClient {
  private apiKey: string;
  private apiUrl: string;
  private axiosInstance: AxiosInstance;

  constructor(config: BytebotConfig) {
    this.apiKey = config.apiKey;
    this.apiUrl = config.apiUrl || 'https://api.bytebot.com/v1';
    
    this.axiosInstance = axios.create({
      baseURL: this.apiUrl,
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      }
    });

    // 添加响应拦截器处理错误
    this.axiosInstance.interceptors.response.use(
      (response) => response,
      (error: AxiosError) => {
        console.error('Bytebot API error:', {
          message: error.message,
          code: error.code,
          status: error.response?.status,
          url: error.config?.url,
          method: error.config?.method
        });
        return Promise.reject(error);
      }
    );
  }

  // 发送消息到Bytebot
  async sendMessage(message: string, conversationId?: string): Promise<BytebotMessageResponse> {
    try {
      const response = await this.axiosInstance.post<BytebotMessageResponse>('/messages', {
        message,
        conversationId: conversationId || undefined
      });
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(`Failed to communicate with Bytebot: ${error.response?.data || error.message}`);
      }
      throw new Error(`Failed to communicate with Bytebot: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 获取对话历史
  async getConversationHistory(conversationId: string): Promise<BytebotConversationResponse> {
    try {
      const response = await this.axiosInstance.get<BytebotConversationResponse>(`/conversations/${conversationId}`);
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(`Failed to get conversation history: ${error.response?.data || error.message}`);
      }
      throw new Error(`Failed to get conversation history: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 创建新对话
  async createConversation(title?: string): Promise<BytebotCreateConversationResponse> {
    try {
      const response = await this.axiosInstance.post<BytebotCreateConversationResponse>(
        '/conversations', 
        title ? { title } : {}
      );
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(`Failed to create conversation: ${error.response?.data || error.message}`);
      }
      throw new Error(`Failed to create conversation: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

// 创建MCP服务器的函数
export function createBytebotMcpServer(config: BytebotConfig): Express {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const bytebotClient = new BytebotClient(config);

  // 定义工具接口和验证
  const tools: McpTool[] = [
    {
      name: "send_bytebot_message",
      description: "向Bytebot发送消息并获取回复",
      parameters: z.object({
        message: z.string().describe("要发送给Bytebot的消息内容"),
        conversationId: z.string().optional().describe("对话ID，用于维持上下文，如果不提供则创建新对话")
      })
    },
    {
      name: "get_bytebot_conversation",
      description: "获取指定对话的历史记录",
      parameters: z.object({
        conversationId: z.string().describe("要获取历史的对话ID")
      })
    },
    {
      name: "create_bytebot_conversation",
      description: "创建一个新的Bytebot对话",
      parameters: z.object({
        title: z.string().optional().describe("对话标题，可选")
      })
    }
  ];

  // 工具映射，便于查找
  const toolMap = tools.reduce((map, tool) => {
    map[tool.name] = tool;
    return map;
  }, {} as Record<string, McpTool>);

  // MCP端点：获取可用工具列表
  app.get('/mcp/tools', (req: Request, res: Response) => {
    res.json({ 
      tools: tools.map(tool => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.parameters
      }))
    });
  });

  // MCP端点：调用工具
  app.post('/mcp/call', async (req: Request, res: Response) => {
    try {
      const { tool, parameters } = req.body;

      if (!tool || !parameters) {
        return res.status(400).json({
          success: false,
          error: "缺少工具名称或参数"
        });
      }

      // 检查工具是否存在
      const toolDefinition = toolMap[tool];
      if (!toolDefinition) {
        return res.status(404).json({
          success: false,
          error: `工具 "${tool}" 不存在`
        });
      }

      // 验证参数
      const validatedParams = toolDefinition.parameters.parse(parameters);
      
      let result;

      switch (tool) {
        case "send_bytebot_message":
          result = await bytebotClient.sendMessage(
            validatedParams.message,
            validatedParams.conversationId
          );
          break;

        case "get_bytebot_conversation":
          result = await bytebotClient.getConversationHistory(validatedParams.conversationId);
          break;

        case "create_bytebot_conversation":
          result = await bytebotClient.createConversation(validatedParams.title);
          break;

        default:
          // 这个情况实际上不会发生，因为我们已经检查过工具是否存在
          return res.status(404).json({
            success: false,
            error: `工具 "${tool}" 不存在`
          });
      }

      res.json({
        success: true,
        result
      });
    } catch (error) {
      // 处理Zod验证错误
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          success: false,
          error: "参数验证失败",
          details: error
        });
      }
      
      console.error('MCP调用错误:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : '发生未知错误'
      });
    }
  });

  // 健康检查端点
  app.get('/health', (req: Request, res: Response) => {
    res.json({ status: 'healthy', timestamp: new Date().toISOString() });
  });

  return app;
}

// 提供一个可直接运行的服务器入口
export function startBytebotMcpServer(config: BytebotConfig, port: number = 8000) {
  const app = createBytebotMcpServer(config);
  
  const server = app.listen(port, () => {
    console.log(`[Bytebot MCP] 服务器运行在 http://localhost:${port}`);
    console.log(`[Bytebot MCP] 连接到Bytebot API: ${config.apiUrl || 'https://api.bytebot.com/v1'}`);
  });
  
  // 优雅关闭
  process.on('SIGTERM', () => {
    console.log('[Bytebot MCP] 正在关闭服务器...');
    server.close(() => {
      console.log('[Bytebot MCP] 服务器已关闭');
    });
  });
  
  process.on('SIGINT', () => {
    console.log('[Bytebot MCP] 正在关闭服务器...');
    server.close(() => {
      console.log('[Bytebot MCP] 服务器已关闭');
    });
  });
  
  return app;
}

// 如果直接运行该文件，则启动服务器
if (require.main === module) {
  // 从环境变量获取配置
  const apiKey = process.env.BYTEBOT_API_KEY;
  
  if (!apiKey) {
    console.error('[Bytebot MCP] 错误: 请设置BYTEBOT_API_KEY环境变量');
    process.exit(1);
  }
  
  startBytebotMcpServer({
    apiKey,
    apiUrl: process.env.BYTEBOT_API_URL
  }, process.env.PORT ? parseInt(process.env.PORT, 10) : 8000);
}