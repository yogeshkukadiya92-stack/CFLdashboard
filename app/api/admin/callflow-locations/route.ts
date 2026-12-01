import { dashboardJson } from "@/lib/dashboard-response";
import { NextResponse } from "next/server";
import { getIntegrationState } from "@/lib/db";
export async function GET(request: Request){const state=await getIntegrationState();if(!state)return NextResponse.json({error:"Database unavailable"},{status:503});const connector=(state.integrations?.callflow&&typeof state.integrations.callflow==="object"?state.integrations.callflow:{}) as Record<string,unknown>;return dashboardJson(request, {shiftEvents:Array.isArray(connector.shiftEvents)?connector.shiftEvents:[],checkIns:Array.isArray(connector.locationCheckIns)?connector.locationCheckIns:[]})}
